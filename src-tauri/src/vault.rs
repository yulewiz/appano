//! Where the secrets live: the system's own keychain. On a phone they never leave it: no backup and no other device can read
//! them, and they can be read after the first unlock, so a check in the background is possible later.
#[cfg(not(target_os = "android"))]
const SERVICE: &str = "Appano";

fn name(source: i64, field: &str) -> String {
    format!("{source}.{field}")
}

#[cfg(target_os = "ios")]
mod kept {
    use super::*;
    use security_framework::{access_control::{ProtectionMode, SecAccessControl}, passwords::{PasswordOptions, delete_generic_password, generic_password, set_generic_password_options}};
    pub fn put(source: i64, field: &str, value: &str) -> Option<()> {
        let mut o = PasswordOptions::new_generic_password(SERVICE, &name(source, field));
        // One that is there keeps its protection and only gets the new words, in one step: when that is refused the old key
        // still works. So nothing is ever deleted first.
        if get(source, field).is_none() {
            o.set_access_control(SecAccessControl::create_with_protection(Some(ProtectionMode::AccessibleAfterFirstUnlockThisDeviceOnly), 0).ok()?);
        }
        set_generic_password_options(value.as_bytes(), o).ok()
    }
    pub fn get(source: i64, field: &str) -> Option<String> {
        generic_password(PasswordOptions::new_generic_password(SERVICE, &name(source, field))).ok().and_then(|x| String::from_utf8(x).ok())
    }
    pub fn drop(source: i64, field: &str) {
        let _ = delete_generic_password(SERVICE, &name(source, field));
    }
}

#[cfg(target_os = "android")]
mod kept {
    use super::*;
    use crate::droid;
    pub fn put(source: i64, field: &str, value: &str) -> Option<()> {
        droid::put(&name(source, field), value)
    }
    pub fn get(source: i64, field: &str) -> Option<String> {
        droid::get(&name(source, field))
    }
    pub fn drop(source: i64, field: &str) {
        droid::drop(&name(source, field));
    }
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod kept {
    use super::*;
    fn entry(source: i64, field: &str) -> Option<keyring::Entry> {
        keyring::Entry::new(SERVICE, &name(source, field)).ok()
    }
    pub fn put(source: i64, field: &str, value: &str) -> Option<()> {
        entry(source, field)?.set_password(value).ok()
    }
    pub fn get(source: i64, field: &str) -> Option<String> {
        entry(source, field)?.get_password().ok()
    }
    pub fn drop(source: i64, field: &str) {
        let _ = entry(source, field).map(|e| e.delete_credential());
    }
}
pub use kept::*;
