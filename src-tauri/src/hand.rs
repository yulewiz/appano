//! The hand-over from the computer to the phone: the connections in one small file, locked with a code that only the
//! computer shows. Whoever finds the file without the code has nothing. AES-256-CBC, then HMAC-SHA256 over everything, both
//! keys from the code with PBKDF2. Apple's CommonCrypto does it on Apple systems, aws-lc everywhere else.
const HEAD: &[u8] = b"APPANO1\n";
const ROUNDS: u32 = 600_000;
/// No I, O, 0 or 1: they look alike on a screen.
#[cfg_attr(mobile, allow(dead_code))]
const LETTERS: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

#[cfg(target_vendor = "apple")]
mod kit {
    use std::ffi::{c_int, c_uint, c_void};
    unsafe extern "C" {
        fn CCKeyDerivationPBKDF(kind: u32, code: *const u8, code_len: usize, salt: *const u8, salt_len: usize, hash: u32, rounds: c_uint, out: *mut u8, out_len: usize) -> c_int;
        fn CCHmac(kind: u32, key: *const c_void, key_len: usize, data: *const c_void, len: usize, out: *mut c_void);
        fn CCCrypt(way: u32, kind: u32, options: u32, key: *const c_void, key_len: usize, iv: *const c_void, data: *const c_void, len: usize, out: *mut c_void, room: usize, moved: *mut usize) -> c_int;
    }
    pub fn random(out: &mut [u8]) -> Option<()> {
        security_framework::random::SecRandom::default().copy_bytes(out).ok()
    }
    pub fn stretch(code: &[u8], salt: &[u8], rounds: u32) -> Option<[u8; 64]> {
        let mut out = [0; 64];
        // 2: PBKDF2, 3: HMAC-SHA256.
        (unsafe { CCKeyDerivationPBKDF(2, code.as_ptr(), code.len(), salt.as_ptr(), salt.len(), 3, rounds, out.as_mut_ptr(), out.len()) } == 0).then_some(out)
    }
    pub fn seal(key: &[u8], data: &[u8]) -> [u8; 32] {
        let mut out = [0; 32];
        unsafe { CCHmac(2, key.as_ptr().cast(), key.len(), data.as_ptr().cast(), data.len(), out.as_mut_ptr().cast()) };
        out
    }
    /// `way` 0 locks, 1 opens. AES with the usual padding.
    pub fn aes(way: u32, key: &[u8], iv: &[u8], data: &[u8]) -> Option<Vec<u8>> {
        let (mut out, mut moved) = (vec![0; data.len() + 16], 0);
        let ok = unsafe { CCCrypt(way, 0, 1, key.as_ptr().cast(), key.len(), iv.as_ptr().cast(), data.as_ptr().cast(), data.len(), out.as_mut_ptr().cast(), out.len(), &mut moved) };
        out.truncate(moved);
        (ok == 0).then_some(out)
    }
}

#[cfg(any(not(target_vendor = "apple"), test))]
#[cfg_attr(target_vendor = "apple", allow(dead_code))]
mod other {
    use aws_lc_rs::{cipher::{AES_256, DecryptionContext, PaddedBlockDecryptingKey, PaddedBlockEncryptingKey, UnboundCipherKey}, hmac, iv::FixedLength, pbkdf2, rand};
    use std::num::NonZeroU32;
    pub fn random(out: &mut [u8]) -> Option<()> {
        rand::fill(out).ok()
    }
    pub fn stretch(code: &[u8], salt: &[u8], rounds: u32) -> Option<[u8; 64]> {
        let mut out = [0; 64];
        pbkdf2::derive(pbkdf2::PBKDF2_HMAC_SHA256, NonZeroU32::new(rounds)?, salt, code, &mut out);
        Some(out)
    }
    pub fn seal(key: &[u8], data: &[u8]) -> [u8; 32] {
        hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), data).as_ref().try_into().unwrap_or_default()
    }
    pub fn aes(way: u32, key: &[u8], iv: &[u8], data: &[u8]) -> Option<Vec<u8>> {
        let (key, iv, mut b) = (UnboundCipherKey::new(&AES_256, key).ok()?, FixedLength::from(<[u8; 16]>::try_from(iv).ok()?), data.to_vec());
        if way == 0 {
            PaddedBlockEncryptingKey::cbc_pkcs7(key).ok()?.less_safe_encrypt(&mut b, aws_lc_rs::cipher::EncryptionContext::Iv128(iv)).ok()?;
            return Some(b);
        }
        let n = PaddedBlockDecryptingKey::cbc_pkcs7(key).ok()?.decrypt(&mut b, DecryptionContext::Iv128(iv)).ok()?.len();
        b.truncate(n);
        Some(b)
    }
}
#[cfg(target_vendor = "apple")]
use kit::*;
#[cfg(not(target_vendor = "apple"))]
use other::*;

/// Twelve letters in three groups: 60 bits.
#[cfg_attr(mobile, allow(dead_code))]
pub fn new_code() -> Option<String> {
    let mut b = [0; 12];
    random(&mut b)?;
    let s: Vec<char> = b.iter().map(|x| LETTERS[(x & 31) as usize] as char).collect();
    Some(s.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-"))
}

/// Lines, spaces and small letters do not matter.
fn plain(code: &str) -> Vec<u8> {
    code.bytes().filter(u8::is_ascii_alphanumeric).map(|x| x.to_ascii_uppercase()).collect()
}

#[cfg_attr(mobile, allow(dead_code))]
pub fn lock(code: &str, text: &[u8]) -> Option<Vec<u8>> {
    let mut fresh = [0; 32];
    random(&mut fresh)?;
    let (salt, iv) = fresh.split_at(16);
    let keys = stretch(&plain(code), salt, ROUNDS)?;
    let body = [HEAD, salt, iv, &aes(0, &keys[..32], iv, text)?].concat();
    let end = seal(&keys[32..], &body);
    Some([&body[..], &end].concat())
}

/// `None` for a wrong code and for a file that was touched: the two can not be told apart.
pub fn unlock(code: &str, file: &[u8]) -> Option<Vec<u8>> {
    if file.len() < HEAD.len() + 32 + 16 + 32 || !file.starts_with(HEAD) {
        return None;
    }
    let (body, end) = file.split_at(file.len() - 32);
    let (salt, rest) = body[HEAD.len()..].split_at(16);
    let (iv, data) = rest.split_at(16);
    let keys = stretch(&plain(code), salt, ROUNDS)?;
    let same = seal(&keys[32..], body).iter().zip(end).fold(0, |a, (x, y)| a | (x ^ y)) == 0;
    if same { aes(1, &keys[..32], iv, data) } else { None }
}

pub fn is_ours(file: &[u8]) -> bool {
    file.starts_with(HEAD)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_with_the_code_and_only_untouched() {
        let code = new_code().unwrap();
        assert!(code.len() == 14 && code.bytes().all(|x| x == b'-' || LETTERS.contains(&x)));
        let text = "{\"a\":\"ğ\"}".repeat(40);
        let file = lock(&code, text.as_bytes()).unwrap();
        assert!(!file.windows(4).any(|w| w == b"\"a\":"), "nothing readable");
        assert_eq!(unlock(&code.to_lowercase().replace('-', " "), &file).unwrap(), text.as_bytes());
        assert!(unlock("ABCD-EFGH-JKLM", &file).is_none());
        for i in [8, 30, 60, file.len() - 1] {
            let mut bad = file.clone();
            bad[i] ^= 1;
            assert!(unlock(&code, &bad).is_none(), "{i}");
        }
        assert!(unlock(&code, &file[..file.len() - 1]).is_none() && unlock(&code, b"APPANO1\n").is_none() && unlock(&code, b"").is_none());
    }

    /// A phone of another make has to open what a Mac has locked.
    #[test]
    #[cfg(target_vendor = "apple")]
    fn both_libraries_agree() {
        let (salt, iv, data) = ([7; 16], [9; 16], b"the same words for both of them");
        let (a, b) = (kit::stretch(b"CODE", &salt, 1000).unwrap(), other::stretch(b"CODE", &salt, 1000).unwrap());
        assert_eq!(a, b);
        assert_eq!(kit::seal(&a[32..], data), other::seal(&a[32..], data));
        let c = kit::aes(0, &a[..32], &iv, data).unwrap();
        assert_eq!(c, other::aes(0, &a[..32], &iv, data).unwrap());
        assert_eq!(other::aes(1, &a[..32], &iv, &c).unwrap(), data);
    }
}
