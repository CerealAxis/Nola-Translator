---
description: "Set up GPG commit signing on Windows and check signatures locally and on GitHub."
---

# GPG signing

GPG signatures identify the signer by their key. GitHub shows **Verified** when the signature, public key, and account identity match.

## Keys

Publish only the public key. Keep the private key, passphrase, and revocation certificate private. SSH authentication for pushing and GPG commit signing are separate.

| Item | Purpose | Can it be shared? |
| --- | --- | --- |
| GPG public key | Verifies a signature and can be registered with GitHub | Yes. Check the identity information it includes. |
| GPG private key and passphrase | Signs commits and protects the key | Keep both private. |
| SSH authentication key | Authenticates Git operations with GitHub | Register the public key only. |

## Install

Install GnuPG or Gpg4win from the [GnuPG download page](https://gnupg.org/download/). Reopen PowerShell and check Git, GPG, and its executable path. When several copies exist, use the same executable to manage keys and sign commits.

```powershell
git --version
gpg --version
Get-Command gpg
```

## Check your keys

Look for a valid key you own with the [S] signing capability. The sec line is the primary key and ssb is a subkey. You can reuse a signing key.

```powershell
gpg --list-secret-keys --keyid-format=long
```

## Generate a key

Choose a signing-capable elliptic-curve or RSA algorithm supported by GnuPG and GitHub. Set an expiry (for example, 1y) and plan to renew it. Use a GitHub-verified email or your GitHub noreply address. Set a passphrase and store backups and the revocation certificate privately.

```powershell
gpg --full-generate-key
git config --get user.email
```

## Add the public key

Replace YOUR_KEY_FINGERPRINT with the full fingerprint. Copy the complete PGP PUBLIC KEY BLOCK and add it under **GitHub → Settings → SSH and GPG keys → New GPG key**. If the output is empty, verify the fingerprint and executable.

```powershell
gpg --fingerprint
gpg --armor --export YOUR_KEY_FINGERPRINT
```

## Configure Git

Run these commands from the repository root, replacing the email and fingerprint. The settings apply to this repository. To choose a specific GPG executable, use git config --local gpg.program with the path shown by Get-Command gpg.

```powershell
git config --local user.email "YOUR_VERIFIED_EMAIL"
git config --local gpg.format openpgp
git config --local user.signingkey YOUR_KEY_FINGERPRINT
git config --local commit.gpgsign true

git config --show-origin --get gpg.format
git config --show-origin --get user.signingkey
git config --show-origin --get commit.gpgsign
```

## Verify

Commit a real change after reviewing the diff. With signing enabled, Git signs ordinary commits. You can also use -S for one commit. Check the signature locally, then push and check the same commit hash on GitHub.

```powershell
git log -1 --show-signature
git verify-commit HEAD
```

## Troubleshoot

For **gpg failed to sign the data**, check the private key, expiration, fingerprint, executable, and passphrase prompt. If GitHub doesn’t show Verified, check the uploaded key and whether the commit email and key identity are linked to your account. When verifying another person’s signature, obtain their public key from a trusted source and check its fingerprint.

## Maintain keys

Track expirations and check that backups can be restored. For a lost key, restore a backup or create a new key. If compromised, revoke it, register a new key, and check where it was used. Coordinate any changes to shared history. For SSH signing, update the signing format and key together.
