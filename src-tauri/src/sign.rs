//! Signing with the user's own key. On Apple systems Apple's Security framework does it, everywhere else aws-lc. Both take
//! the body of a PKCS#8 file and give the raw signature a JSON web token wants.

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    /// ECDSA over P-256 with SHA-256, as r and s in 64 bytes.
    Es256,
    /// RSA PKCS#1 v1.5 with SHA-256.
    Rs256,
}

#[cfg(not(target_vendor = "apple"))]
pub fn sign(kind: Kind, pkcs8: &[u8], text: &[u8]) -> Option<Vec<u8>> {
    use aws_lc_rs::{rand::SystemRandom, signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, RSA_PKCS1_SHA256, RsaKeyPair}};
    let rng = SystemRandom::new();
    if kind == Kind::Es256 {
        let k = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8).ok()?;
        return Some(k.sign(&rng, text).ok()?.as_ref().to_vec());
    }
    let k = RsaKeyPair::from_pkcs8(pkcs8).ok()?;
    let mut out = vec![0; k.public_modulus_len()];
    k.sign(&RSA_PKCS1_SHA256, &rng, text, &mut out).ok()?;
    Some(out)
}

#[cfg(target_vendor = "apple")]
pub fn sign(kind: Kind, pkcs8: &[u8], text: &[u8]) -> Option<Vec<u8>> {
    use core_foundation::{base::TCFType, data::CFData, dictionary::CFDictionary, string::CFString};
    use security_framework::key::{Algorithm, SecKey};
    use security_framework_sys::{item::{kSecAttrKeyClass, kSecAttrKeyClassPrivate, kSecAttrKeyType, kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeyTypeRSA}, key::SecKeyCreateWithData};
    let data = CFData::from_buffer(&if kind == Kind::Es256 { point(pkcs8)? } else { inner(pkcs8)?.to_vec() });
    let key = unsafe {
        let s = |x| CFString::wrap_under_get_rule(x);
        let about = CFDictionary::from_CFType_pairs(&[(s(kSecAttrKeyClass), s(kSecAttrKeyClassPrivate)), (s(kSecAttrKeyType), s(if kind == Kind::Es256 { kSecAttrKeyTypeECSECPrimeRandom } else { kSecAttrKeyTypeRSA }))]);
        let mut trouble = std::ptr::null_mut();
        let k = SecKeyCreateWithData(data.as_concrete_TypeRef(), about.as_concrete_TypeRef(), &mut trouble);
        if !trouble.is_null() {
            drop(core_foundation::error::CFError::wrap_under_create_rule(trouble));
        }
        if k.is_null() {
            return None;
        }
        SecKey::wrap_under_create_rule(k)
    };
    match kind {
        Kind::Es256 => raw(&key.create_signature(Algorithm::ECDSASignatureMessageX962SHA256, text).ok()?),
        Kind::Rs256 => key.create_signature(Algorithm::RSASignatureMessagePKCS1v15SHA256, text).ok(),
    }
}

/// One element of a DER file: its tag, its content, and what comes after it.
#[cfg(any(target_vendor = "apple", test))]
fn element(b: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, b) = b.split_first()?;
    let (&first, b) = b.split_first()?;
    let (len, b) = if first < 0x80 {
        (first as usize, b)
    } else {
        let n = (first & 0x7f) as usize;
        if n == 0 || n > 4 || b.len() < n {
            return None;
        }
        (b[..n].iter().fold(0usize, |a, &x| a << 8 | x as usize), &b[n..])
    };
    (b.len() >= len).then(|| (tag, &b[..len], &b[len..]))
}

/// PKCS#8 wraps the real key: a version, the kind of key, then the key itself.
#[cfg(any(target_vendor = "apple", test))]
fn inner(pkcs8: &[u8]) -> Option<&[u8]> {
    let (0x30, all, _) = element(pkcs8)? else { return None };
    let (0x02, _, rest) = element(all)? else { return None };
    let (0x30, _, rest) = element(rest)? else { return None };
    match element(rest)? { (0x04, key, _) => Some(key), _ => None }
}

/// Apple wants an elliptic key as public point followed by the secret number.
#[cfg(any(target_vendor = "apple", test))]
fn point(pkcs8: &[u8]) -> Option<Vec<u8>> {
    let (0x30, all, _) = element(inner(pkcs8)?)? else { return None };
    let (0x02, _, rest) = element(all)? else { return None };
    let (0x04, secret, mut rest) = element(rest)? else { return None };
    while let Some((tag, value, next)) = element(rest) {
        if tag == 0xa1 {
            let (0x03, bits, _) = element(value)? else { return None };
            let public = bits.strip_prefix(&[0])?;
            return (public.len() == 65 && secret.len() == 32).then(|| [public, secret].concat());
        }
        rest = next;
    }
    None
}

/// r and s from their DER envelope to 32 bytes each.
#[cfg(any(target_vendor = "apple", test))]
fn raw(der: &[u8]) -> Option<Vec<u8>> {
    let (0x30, both, _) = element(der)? else { return None };
    let (0x02, r, rest) = element(both)? else { return None };
    let (0x02, s, _) = element(rest)? else { return None };
    let mut out = vec![0; 64];
    for (i, n) in [r, s].into_iter().enumerate() {
        let n = &n[n.iter().take_while(|&&x| x == 0).count()..];
        if n.len() > 32 {
            return None;
        }
        out[(i + 1) * 32 - n.len()..(i + 1) * 32].copy_from_slice(n);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_numbers_are_filled_up_and_nonsense_is_refused() {
        let der = [0x30, 0x08, 0x02, 0x02, 0x00, 0x80, 0x02, 0x02, 0x01, 0x02];
        let out = raw(&der).unwrap();
        assert_eq!((out.len(), out[31], out[62], out[63]), (64, 0x80, 1, 2));
        for bad in [&[][..], &[0x30], &[0x30, 0x85, 1, 1, 1, 1, 1], &[0x30, 0x05, 0x02], b"hello world"] {
            assert!(element(bad).is_none() || inner(bad).is_none());
            assert!(point(bad).is_none() && raw(bad).is_none() && sign(Kind::Es256, bad, b"x").is_none() && sign(Kind::Rs256, bad, b"x").is_none());
        }
    }
}
