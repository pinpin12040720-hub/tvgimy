// Tizen author certificate (Tizen Developers CA, like Tizen Studio's "Tizen" profile) — same as
// tizen.js create-tizen-cert but with the author's own private key in the .p12 (tizen.js 1.0.1 packs
// the CA key, so the author signature never verifies: "Signed with wrong key").
// node make_cert.js <out.p12> <password>   (needs ~/share/.tizen-cert from tizen.js; run from its folder for node-forge)
const forge = require('node-forge'), fs = require('fs'), path = require('path'), os = require('os');
const [out, pw] = process.argv.slice(2);
const dir = path.join(os.homedir(), 'share/.tizen-cert/developer');
const key = forge.pki.rsa.generateKeyPair(1024);
const cert = forge.pki.createCertificate();
cert.publicKey = key.publicKey;
cert.serialNumber = '0' + Date.now().toString(16);
cert.validity.notBefore = new Date(Date.now() - 86400000);
cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 86400000);
cert.setSubject([{ name: 'commonName', value: 'tvgimy' }]);
const ca = forge.pki.certificateFromPem(fs.readFileSync(path.join(dir, 'tizen-developer-ca.cer'), 'utf-8'));
cert.setIssuer(ca.subject.attributes);
cert.setExtensions([{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, digitalSignature: true, nonRepudiation: true, keyEncipherment: true, dataEncipherment: true }, { name: 'extKeyUsage', codeSigning: true }]);
const caKey = forge.pki.decryptRsaPrivateKey(fs.readFileSync(path.join(dir, 'tizen-developer-ca-privatekey.pem'), 'utf-8'), 'tizencertificatefordevelopercaroqkfwk');
cert.sign(caKey, forge.md.sha512.create());
if (!ca.verify(cert)) throw new Error('chain does not verify');
const p12 = forge.pkcs12.toPkcs12Asn1(key.privateKey, [cert, ca], pw, { generateLocalKeyId: true, friendlyName: 'UserCertificate', algorithm: '3des' });
fs.writeFileSync(out, Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'));
console.log('ok', out);
