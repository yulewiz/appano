//! The database file. The tables and every rule about them are in src/core/db.ts; this side only runs what it is given.
use rusqlite::{Connection, params_from_iter, types::Value as Sql, types::ValueRef};
use serde_json::{Map, Number, Value};
use std::{path::Path, sync::Mutex, time::Duration};

pub struct Store(Mutex<Connection>);

fn bind(v: &Value) -> Result<Sql, String> {
    Ok(match v {
        Value::Null => Sql::Null,
        Value::String(s) => Sql::Text(s.clone()),
        Value::Number(n) => n.as_i64().map(Sql::Integer).or_else(|| n.as_f64().map(Sql::Real)).ok_or("not a number")?,
        _ => return Err("only text, numbers and null".into()),
    })
}

/// One statement: the SQL, then its values.
fn split(line: &[Value]) -> Result<(&str, Vec<Sql>), String> {
    let (sql, rest) = line.split_first().ok_or("empty statement")?;
    Ok((sql.as_str().ok_or("not a statement")?, rest.iter().map(bind).collect::<Result<_, _>>()?))
}

impl Store {
    pub fn open(file: &Path) -> Result<Self, String> {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        Self::set_up(Connection::open(file).map_err(|e| e.to_string())?)
    }

    pub fn memory() -> Result<Self, String> {
        Self::set_up(Connection::open_in_memory().map_err(|e| e.to_string())?)
    }

    fn set_up(c: Connection) -> Result<Self, String> {
        c.busy_timeout(Duration::from_secs(5)).map_err(|e| e.to_string())?;
        c.execute_batch("PRAGMA journal_mode = WAL").map_err(|e| e.to_string())?;
        // SQL comes from our own window, still: it has no reason to open another file or load code.
        c.set_limit(rusqlite::limits::Limit::SQLITE_LIMIT_ATTACHED, 0).map_err(|e| e.to_string())?;
        Ok(Self(Mutex::new(c)))
    }

    pub fn all(&self, line: &[Value]) -> Result<Vec<Map<String, Value>>, String> {
        let (sql, values) = split(line)?;
        let c = self.0.lock().map_err(|e| e.to_string())?;
        let mut q = c.prepare_cached(sql).map_err(|e| e.to_string())?;
        let names: Vec<String> = q.column_names().into_iter().map(String::from).collect();
        let mut rows = q.query(params_from_iter(values)).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        while let Some(r) = rows.next().map_err(|e| e.to_string())? {
            let mut m = Map::new();
            for (i, n) in names.iter().enumerate() {
                m.insert(n.clone(), match r.get_ref(i).map_err(|e| e.to_string())? {
                    ValueRef::Null | ValueRef::Blob(_) => Value::Null,
                    ValueRef::Integer(x) => x.into(),
                    ValueRef::Real(x) => Number::from_f64(x).map_or(Value::Null, Value::Number),
                    ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned().into(),
                });
            }
            out.push(m);
        }
        Ok(out)
    }

    /// All of it or nothing.
    pub fn batch(&self, list: &[Vec<Value>]) -> Result<(), String> {
        let mut c = self.0.lock().map_err(|e| e.to_string())?;
        let t = c.transaction().map_err(|e| e.to_string())?;
        for line in list {
            let (sql, values) = split(line)?;
            t.prepare_cached(sql).and_then(|mut q| q.execute(params_from_iter(values))).map_err(|e| e.to_string())?;
        }
        t.commit().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn list(v: Value) -> Vec<Vec<Value>> {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn a_half_written_batch_is_rolled_back() {
        let s = Store::memory().unwrap();
        s.batch(&list(json!([["CREATE TABLE t(a TEXT NOT NULL, b REAL)"], ["PRAGMA user_version = 3"]]))).unwrap();
        assert!(s.batch(&list(json!([["INSERT INTO t VALUES(?, ?)", "x", 1.5], ["INSERT INTO t VALUES(?, ?)", null, 1]]))).is_err());
        assert_eq!(s.all(&[json!("SELECT * FROM t")]).unwrap().len(), 0);
        s.batch(&list(json!([["INSERT INTO t VALUES(?, ?)", "ş", 1.5], ["INSERT INTO t VALUES(?, ?)", "y", null]]))).unwrap();
        assert_eq!(json!(s.all(&[json!("SELECT a, b, 7 c FROM t WHERE a <> ? ORDER BY a"), json!("q")]).unwrap()), json!([{"a": "y", "b": null, "c": 7}, {"a": "ş", "b": 1.5, "c": 7}]));
        assert_eq!(json!(s.all(&[json!("PRAGMA user_version")]).unwrap()), json!([{"user_version": 3}]));
        assert!(s.batch(&list(json!([["ATTACH DATABASE ':memory:' AS other"]]))).is_err());
    }
}
