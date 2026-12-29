//! The only way from Appano to a store: https, GET, the hosts a connector lists, no redirects. It holds the secrets and
//! signs every request, so the window and the connectors never see one again after it was typed in. src/host does the same
//! on Node, the tests of both sides check the same promises.
use crate::{hand, sign::{self, sign}, vault};
use base64::{Engine, engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashMap, io::Read, sync::Mutex, time::{Duration, SystemTime, UNIX_EPOCH}};
use tauri::Url;

/// Written by `npm run build` from src/connectors. The window cannot change it.
const LIST: &str = include_str!("../connectors.json");
const GOOGLE: &str = "https://oauth2.googleapis.com/token";
const LIMIT: u64 = 64 * 1024 * 1024;

pub type Values = HashMap<String, String>;

#[derive(Deserialize, Clone)]
#[serde(tag = "type", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Auth {
    AppStoreConnect { key_id: String, issuer_id: String, private_key: String },
    GoogleServiceAccount { json: String, scopes: Vec<String> },
    Bearer { token: String },
    None,
}

#[derive(Deserialize, Clone)]
pub struct Kind {
    pub id: String,
    name: String,
    hosts: Vec<String>,
    /// Public hosts. The key is never sent there.
    open: Vec<String>,
    auth: Auth,
    secrets: Vec<String>,
}

/// `trouble` is one of the words of src/core/types.ts. The message never carries a secret or the body of an answer.
#[derive(Serialize, Debug)]
pub struct Trouble {
    pub trouble: &'static str,
    pub message: String,
}
fn trouble(trouble: &'static str, message: impl Into<String>) -> Trouble {
    Trouble { trouble, message: message.into() }
}

#[derive(Serialize)]
pub struct Reply {
    status: u16,
    body: String,
    /// What the store wrote in Retry-After: seconds or a date.
    after: Option<String>,
}

/// A connection that came from another device.
#[derive(Serialize)]
pub struct Received {
    attempt: u64,
    connector: String,
    fields: Values,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Who {
    Saved(i64),
    Attempt(u64),
}

struct Open {
    kind: Kind,
    values: Values,
    /// With the second it ends at, on the wall clock: `Instant` stands still while a Mac or a phone sleeps, and a token that
    /// ended during the sleep would still look good.
    token: Option<(String, u64)>,
}

pub struct Door {
    kinds: Vec<Kind>,
    agent: ureq::Agent,
    open: Mutex<(HashMap<Who, Open>, u64)>,
}

fn b64(x: impl AsRef<[u8]>) -> String {
    URL_SAFE_NO_PAD.encode(x)
}

/// The body of a PKCS#8 file.
fn pem(text: &str) -> Result<Vec<u8>, Trouble> {
    let no = || trouble("auth", "This is not a private key file");
    let (_, rest) = text.split_once("-----BEGIN PRIVATE KEY-----").ok_or_else(no)?;
    let (body, _) = rest.split_once("-----END PRIVATE KEY-----").ok_or_else(no)?;
    STANDARD.decode(body.split_whitespace().collect::<String>()).map_err(|_| no())
}

fn jwt(alg: &str, head: Value, claims: Value, key: &str) -> Result<String, Trouble> {
    let mut h = json!({ "alg": alg, "typ": "JWT" });
    h.as_object_mut().unwrap().extend(head.as_object().unwrap().clone());
    let text = format!("{}.{}", b64(h.to_string()), b64(claims.to_string()));
    let kind = if alg == "ES256" { sign::Kind::Es256 } else { sign::Kind::Rs256 };
    let sig = sign(kind, &pem(key)?, text.as_bytes()).ok_or_else(|| trouble("auth", "The private key could not be read"))?;
    Ok(format!("{text}.{}", b64(sig)))
}

fn apple_token(kid: &str, iss: &str, key: &str, now: u64) -> Result<String, Trouble> {
    jwt("ES256", json!({ "kid": kid }), json!({ "iss": iss, "iat": now, "exp": now + 1140, "aud": "appstoreconnect-v1" }), key)
}

/// What is sent to Google for a token. The address inside the file is not trusted: a doctored file could send it elsewhere.
fn google_claim(file: &str, scopes: &[String], now: u64) -> Result<String, Trouble> {
    let j: Value = serde_json::from_str(file).map_err(|_| trouble("auth", "This is not a service account file"))?;
    let s = |k: &str| j[k].as_str().unwrap_or_default().to_string();
    jwt("RS256", json!({ "kid": s("private_key_id") }), json!({ "iss": s("client_email"), "scope": scopes.join(" "), "aud": GOOGLE, "iat": now, "exp": now + 3600 }), &s("private_key"))
}

/// The address, and whether the key goes with it.
fn allowed(kind: &Kind, url: &str) -> Result<(Url, bool), Trouble> {
    let no = || trouble("schema", format!("{} may not talk to this address", kind.id));
    let u = Url::parse(url).map_err(|_| no())?;
    let within = |list: &[String]| u.host_str().is_some_and(|h| list.iter().any(|x| x == h));
    let own = within(&kind.hosts);
    if u.scheme() != "https" || !(own || within(&kind.open)) || !u.username().is_empty() || u.password().is_some() || u.port().is_some() { Err(no()) } else { Ok((u, own)) }
}

/// Sales reports come as a gzip file, Google Play writes its reports in UTF-16.
fn text(mut body: Vec<u8>) -> Result<String, std::io::Error> {
    if body.starts_with(&[0x1f, 0x8b]) {
        let mut out = Vec::new();
        GzDecoder::new(&body[..]).take(LIMIT).read_to_end(&mut out)?;
        body = out;
    }
    if body.starts_with(&[0xff, 0xfe]) {
        let wide: Vec<u16> = body[2..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        return Ok(String::from_utf16_lossy(&wide));
    }
    Ok(String::from_utf8_lossy(body.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&body)).into_owned())
}

/// A stored field that starts with @ is a path: the file stays where it is and is read when needed.
fn from_file(path: &str) -> String {
    let p = path.trim_start_matches('@');
    let p = match (p.strip_prefix('~'), std::env::home_dir()) { (Some(rest), Some(home)) => format!("{}{rest}", home.display()), _ => p.to_string() };
    std::fs::read_to_string(p).unwrap_or_default()
}

/// Apple's own connection security on Apple systems, rustls everywhere else.
fn tls() -> ureq::tls::TlsConfig {
    #[cfg(target_vendor = "apple")]
    return ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
    #[cfg(not(target_vendor = "apple"))]
    ureq::tls::TlsConfig::default()
}

/// A kept token that is refused says nothing about the key: only a refused new one does.
fn twice<K, R>(kept: Option<K>, ask: impl Fn(Option<K>) -> Result<R, Trouble>, status: impl Fn(&R) -> u16) -> Result<R, Trouble> {
    let old = kept.is_some();
    let r = ask(kept)?;
    if old && status(&r) == 401 { ask(None) } else { Ok(r) }
}

/// Still to be used? Not when the clock was turned back by more than a token lives, either.
fn good(until: u64, now: u64) -> bool {
    until > now && until - now <= 3600
}

impl Door {
    pub fn new() -> Self {
        let agent = ureq::Agent::config_builder()
            .tls_config(tls())
            .https_only(true)
            .http_status_as_error(false)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .user_agent(concat!("Appano/", env!("CARGO_PKG_VERSION")))
            .build()
            .into();
        Self { kinds: serde_json::from_str(LIST).expect("connectors.json"), agent, open: Mutex::new((HashMap::new(), 0)) }
    }

    pub fn kind(&self, id: &str) -> Result<Kind, Trouble> {
        self.kinds.iter().find(|k| k.id == id).cloned().ok_or_else(|| trouble("missing", "Unknown connector"))
    }

    /// Keeps typed values in memory while the user tries them.
    pub fn attempt(&self, id: &str, values: Values) -> Result<u64, Trouble> {
        self.start(vec![(self.kind(id)?, values)]).pop().ok_or_else(|| trouble("missing", "Nothing to try"))
    }

    /// Older tries that were not kept are over.
    fn start(&self, list: Vec<(Kind, Values)>) -> Vec<u64> {
        let mut o = self.open.lock().unwrap();
        o.0.retain(|w, _| matches!(w, Who::Saved(_)));
        list.into_iter().map(|(kind, values)| { o.1 += 1; let n = o.1; o.0.insert(Who::Attempt(n), Open { kind, values, token: None }); n }).collect()
    }

    /// Every connection, with its secrets, in a locked file. The code goes to the screen, the secrets never do.
    #[cfg_attr(mobile, allow(dead_code))]
    pub fn hand_over(&self, list: Vec<(i64, String, Values)>) -> Result<(Vec<u8>, String), Trouble> {
        let mut out = Vec::new();
        for (source, id, fields) in list {
            self.saved(source, &id, fields)?;
            let o = self.open.lock().unwrap();
            out.push(json!({ "connector": id, "values": o.0.get(&Who::Saved(source)).map(|x| &x.values) }));
        }
        let no = || trouble("auth", "The file could not be made");
        let code = hand::new_code().ok_or_else(no)?;
        Ok((hand::lock(&code, json!({ "v": 1, "list": out }).to_string().as_bytes()).ok_or_else(no)?, code))
    }

    /// Opens such a file. Every connection in it becomes a try, the window gets back only what is not secret.
    pub fn hand_in(&self, file: &[u8], code: &str) -> Result<Vec<Received>, Trouble> {
        #[derive(Deserialize)]
        struct One { connector: String, values: Values }
        #[derive(Deserialize)]
        struct All { list: Vec<One> }
        if !hand::is_ours(file) {
            return Err(trouble("schema", "This file is not from Appano"));
        }
        let text = hand::unlock(code, file).ok_or_else(|| trouble("auth", "The code does not fit this file"))?;
        let all: All = serde_json::from_slice(&text).map_err(|_| trouble("schema", "This file is not from Appano"))?;
        let list = all.list.into_iter().map(|x| Ok((self.kind(&x.connector)?, x.values))).collect::<Result<Vec<_>, Trouble>>()?;
        let open: Vec<_> = list.iter().map(|(k, v)| (k.id.clone(), v.iter().filter(|(f, _)| !k.secrets.contains(f)).map(|(a, b)| (a.clone(), b.clone())).collect::<Values>())).collect();
        Ok(self.start(list).into_iter().zip(open).map(|(attempt, (connector, fields))| Received { attempt, connector, fields }).collect())
    }

    pub fn keep(&self, attempt: u64, source: i64) -> Result<(), Trouble> {
        let o = self.open.lock().unwrap().0.remove(&Who::Attempt(attempt)).ok_or_else(|| trouble("missing", "This try is over"))?;
        for f in &o.kind.secrets {
            vault::put(source, f, &STANDARD.encode(o.values.get(f).map(String::as_str).unwrap_or_default())).ok_or_else(|| trouble("auth", "The keychain refused"))?;
        }
        Ok(())
    }

    /// `fields` are the ones in the database, never a secret itself.
    pub fn saved(&self, source: i64, id: &str, mut fields: Values) -> Result<(), Trouble> {
        let kind = self.kind(id)?;
        for f in &kind.secrets {
            let v = match fields.get(f) {
                Some(p) if p.starts_with('@') => from_file(p),
                _ => vault::get(source, f).and_then(|x| STANDARD.decode(x).ok()).and_then(|x| String::from_utf8(x).ok()).unwrap_or_default(),
            };
            fields.insert(f.clone(), v);
        }
        let mut o = self.open.lock().unwrap();
        let token = o.0.remove(&Who::Saved(source)).filter(|x| x.values == fields).and_then(|x| x.token);
        o.0.insert(Who::Saved(source), Open { kind, values: fields, token });
        Ok(())
    }

    pub fn forget(&self, source: i64, id: &str) -> Result<(), Trouble> {
        self.open.lock().unwrap().0.remove(&Who::Saved(source));
        for f in &self.kind(id)?.secrets {
            vault::drop(source, f);
        }
        Ok(())
    }

    /// The token a request carries. It lives in memory and is renewed before it ends.
    fn token(&self, who: Who, kind: &Kind, v: &Values, kept: Option<(String, u64)>) -> Result<Option<String>, Trouble> {
        let get = |k: &String| v.get(k).map(String::as_str).unwrap_or_default();
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default();
        if let Some((t, until)) = kept && good(until, now) {
            return Ok(Some(t));
        }
        let (token, minutes) = match &kind.auth {
            Auth::None => return Ok(None),
            Auth::Bearer { token } => return Ok(Some(get(token).to_string())),
            Auth::AppStoreConnect { key_id, issuer_id, private_key } => (apple_token(get(key_id), get(issuer_id), get(private_key), now)?, 15),
            Auth::GoogleServiceAccount { json, scopes } => {
                let claim = google_claim(get(json), scopes, now)?;
                let mut r = self.agent.post(GOOGLE).send_form([("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"), ("assertion", claim.as_str())]).map_err(|_| trouble("network", format!("{}: no connection", kind.name)))?;
                match r.status().as_u16() {
                    429 => return Err(trouble("quota", "Google did not answer")),
                    500.. => return Err(trouble("network", "Google did not answer")),
                    _ => {}
                }
                let d: Value = r.body_mut().read_json().unwrap_or_default();
                (d["access_token"].as_str().ok_or_else(|| trouble("auth", "Google did not accept this service account"))?.to_string(), 45)
            }
        };
        if let Some(o) = self.open.lock().unwrap().0.get_mut(&who) {
            o.token = Some((token.clone(), now + minutes * 60));
        }
        Ok(Some(token))
    }

    pub fn get(&self, who: Who, url: &str) -> Result<Reply, Trouble> {
        let (kind, values, kept) = {
            let o = self.open.lock().unwrap();
            let x = o.0.get(&who).ok_or_else(|| trouble("missing", "This connection is not open"))?;
            (x.kind.clone(), x.values.clone(), x.token.clone())
        };
        let ((u, own), none) = (allowed(&kind, url)?, |_| trouble("network", format!("{}: no connection", kind.name)));
        let ask = |kept: Option<(String, u64)>| {
            let mut q = self.agent.get(u.as_str());
            if own && let Some(t) = self.token(who, &kind, &values, kept)? {
                q = q.header("Authorization", format!("Bearer {t}"));
            }
            q.call().map_err(none)
        };
        let mut r = twice(kept.filter(|_| own), ask, |r| r.status().as_u16())?;
        let body = r.body_mut().with_config().limit(LIMIT).read_to_vec().map_err(none)?;
        let after = r.headers().get("retry-after").and_then(|x| x.to_str().ok()).map(String::from);
        let kind_of = r.headers().get("content-type").and_then(|x| x.to_str().ok()).unwrap_or_default().split(';').next().unwrap_or_default();
        if let "image/png" | "image/jpeg" | "image/webp" = kind_of {
            let body = if body.len() > 2_000_000 { String::new() } else { format!("data:{kind_of};base64,{}", STANDARD.encode(body)) };
            return Ok(Reply { status: r.status().as_u16(), body, after });
        }
        Ok(Reply { status: r.status().as_u16(), body: text(body).map_err(|_| trouble("schema", format!("{}: the answer could not be read", kind.name)))?, after })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::GzEncoder};
    use aws_lc_rs::{rand::SystemRandom, signature::{ECDSA_P256_SHA256_FIXED, ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair, RSA_PKCS1_2048_8192_SHA256, RsaKeyPair, UnparsedPublicKey}};
    use std::{io::Write, process::Command};

    #[test]
    fn a_refused_old_token_is_followed_by_a_new_one() {
        let asked = std::cell::RefCell::new(vec![]);
        let run = |kept: Option<&'static str>, old: u16, new: u16| {
            asked.borrow_mut().clear();
            let r = twice(kept, |k| { asked.borrow_mut().push(k); Ok(if k.is_some() { old } else { new }) }, |s| *s).ok();
            (r, asked.borrow().len())
        };
        assert_eq!([run(Some("old"), 401, 200), run(Some("old"), 200, 200), run(Some("old"), 403, 200), run(None, 0, 401), run(Some("old"), 401, 401)], [(Some(200), 2), (Some(200), 1), (Some(403), 1), (Some(401), 1), (Some(401), 2)]);
    }
    #[test]
    fn a_token_ends_on_the_wall_clock() {
        assert!(good(1_000, 900) && !good(1_000, 1_000) && !good(1_000, 9_000) && !good(100_000, 1_000));
    }

    fn file(der: &[u8]) -> String {
        format!("-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n", STANDARD.encode(der))
    }
    fn parts(t: &str) -> (Value, Value, String, Vec<u8>) {
        let p: Vec<&str> = t.split('.').collect();
        let j = |x: &str| serde_json::from_slice(&URL_SAFE_NO_PAD.decode(x).unwrap()).unwrap();
        (j(p[0]), j(p[1]), format!("{}.{}", p[0], p[1]), URL_SAFE_NO_PAD.decode(p[2]).unwrap())
    }

    #[test]
    fn a_connector_reaches_only_its_own_hosts_over_https() {
        let k = Door::new().kind("app-store-connect").unwrap();
        for u in ["https://evil.example/v1", "http://api.appstoreconnect.apple.com/v1", "https://api.appstoreconnect.apple.com:8443/", "https://a@api.appstoreconnect.apple.com/", "https://api.appstoreconnect.apple.com.evil.example/", "file:///etc/hosts", "nonsense"] {
            assert!(allowed(&k, u).is_err(), "{u}");
        }
        assert!(allowed(&k, "https://api.appstoreconnect.apple.com/v1/apps?limit=1").is_ok_and(|x| x.1));
        assert!(allowed(&k, "https://itunes.apple.com/lookup?id=1").is_ok_and(|x| !x.1), "a public host never gets the key");
    }

    #[test]
    fn apple_gets_a_valid_short_lived_token() {
        let rng = SystemRandom::new();
        let der = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let open = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, der.as_ref()).unwrap();
        let (h, c, data, sig) = parts(&apple_token("K1", "I1", &file(der.as_ref()), 1000).unwrap());
        assert_eq!((h, c), (json!({"alg": "ES256", "typ": "JWT", "kid": "K1"}), json!({"iss": "I1", "aud": "appstoreconnect-v1", "iat": 1000, "exp": 2140})));
        UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, open.public_key().as_ref()).verify(data.as_bytes(), &sig).unwrap();
        assert!(apple_token("K1", "I1", "nonsense", 1000).unwrap_err().message.contains("not a private key"));
    }

    #[test]
    fn google_is_asked_at_its_own_address_whatever_the_file_says() {
        // The key is made on the spot, so no key file has to live in the repository.
        let out = Command::new("openssl").args(["genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"]).output().expect("openssl");
        let key = String::from_utf8(out.stdout).unwrap();
        let claim = google_claim(&json!({"client_email": "a@b", "private_key": key, "token_uri": "https://evil.example/token"}).to_string(), &["s1".into(), "s2".into()], 1000).unwrap();
        let (h, c, data, sig) = parts(&claim);
        assert_eq!((h["alg"].as_str(), c["aud"].as_str(), c["scope"].as_str(), c["iss"].as_str()), (Some("RS256"), Some(GOOGLE), Some("s1 s2"), Some("a@b")));
        let k = RsaKeyPair::from_pkcs8(&pem(&key).unwrap()).unwrap();
        UnparsedPublicKey::new(&RSA_PKCS1_2048_8192_SHA256, k.public_key().as_ref()).verify(data.as_bytes(), &sig).unwrap();
        assert!(google_claim("{}", &[], 0).unwrap_err().message.contains("not a private key"));
    }

    #[test]
    fn packed_and_wide_reports_become_text() {
        let mut z = GzEncoder::new(Vec::new(), Compression::fast());
        z.write_all("Gün,1".as_bytes()).unwrap();
        assert_eq!(text(z.finish().unwrap()).unwrap(), "Gün,1");
        let wide: Vec<u8> = [0xff, 0xfe].into_iter().chain("Gün".encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert_eq!(text(wide).unwrap(), "Gün");
        assert_eq!(text(b"plain".to_vec()).unwrap(), "plain");
    }

    #[test]
    fn a_hand_over_brings_every_connection_and_shows_no_secret() {
        let path = std::env::temp_dir().join("appano-test-key");
        std::fs::write(&path, "TOP SECRET").unwrap();
        let at = format!("@{}", path.display());
        let (mac, phone) = (Door::new(), Door::new());
        let (file, code) = mac.hand_over(vec![(1, "app-store-connect".into(), Values::from([("privateKey".into(), at.clone()), ("keyId".into(), "K".into())])), (2, "google-play".into(), Values::from([("serviceAccount".into(), at), ("packageName".into(), "a.b".into())]))]).unwrap();
        assert!(phone.hand_in(&file, "ABCD-EFGH-JKLM").is_err_and(|e| e.trouble == "auth") && phone.hand_in(b"hello", &code).is_err_and(|e| e.trouble == "schema"));
        let got = phone.hand_in(&file, &code).unwrap();
        assert_eq!(got.iter().map(|x| x.connector.as_str()).collect::<Vec<_>>(), ["app-store-connect", "google-play"]);
        assert!(!json!(got).to_string().contains("SECRET") && got[0].fields["keyId"] == "K" && got[1].fields["packageName"] == "a.b");
        let o = phone.open.lock().unwrap();
        assert!(got.iter().all(|x| o.0[&Who::Attempt(x.attempt)].values.values().any(|v| v == "TOP SECRET")));
    }

    #[test]
    fn a_try_that_is_over_cannot_be_used() {
        let d = Door::new();
        let a = d.attempt("google-play", Values::new()).unwrap();
        let b = d.attempt("google-play", Values::new()).unwrap();
        assert!(d.get(Who::Attempt(a), "https://androidpublisher.googleapis.com/").is_err_and(|e| e.trouble == "missing"));
        assert!(d.get(Who::Attempt(b), "https://evil.example/").is_err_and(|e| e.trouble == "schema"));
        assert!(d.attempt("nothing", Values::new()).is_err());
    }
}
