use super::{ERROR, Key, Result};
use ml_kem::{
    Decapsulate, Encapsulate, Kem, KeyExport, MlKem768, TryKeyInit,
    ml_kem_768::{Ciphertext, DecapsulationKey, EncapsulationKey},
};
use std::rc::Rc;
use zeroize::Zeroize;

pub const EK: usize = 1184;
pub const CT: usize = 1088;

#[derive(Clone)]
pub struct Receiver(Rc<DecapsulationKey>);

impl Receiver {
    pub fn generate() -> Self {
        Self(Rc::new(MlKem768::generate_keypair().0))
    }

    pub fn public(&self) -> Vec<u8> {
        self.0.encapsulation_key().to_bytes().to_vec()
    }

    pub fn open(&self, bytes: &[u8]) -> Result<Key> {
        let ct = Ciphertext::try_from(bytes).map_err(|_| ERROR)?;
        let mut shared = self.0.decapsulate(&ct);
        let key = Key::new(shared.as_slice().try_into().unwrap());
        shared.zeroize();
        Ok(key)
    }
}

pub fn encapsulate(bytes: &[u8]) -> Result<(Vec<u8>, Key)> {
    let ek = EncapsulationKey::new_from_slice(bytes).map_err(|_| ERROR)?;
    let (ct, mut shared) = ek.encapsulate();
    let key = Key::new(shared.as_slice().try_into().unwrap());
    shared.zeroize();
    Ok((ct.to_vec(), key))
}
