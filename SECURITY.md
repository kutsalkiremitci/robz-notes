# Security

## Reporting a problem

Please do not write security problems in public issues. Use
[Report a vulnerability](https://github.com/kutsalkiremitci/robz-notes/security/advisories/new) on GitHub; only the
maintainer can read it. If that page is not available, open an issue that says only that you have a security report, with
no details, and you will get a private way to send it.

Include the app version, your operating system and the steps to repeat it. Do not send real passwords or notes.

Fixes go into the latest release. Older versions are not patched.

## What counts

- A hidden page or the hidden app appearing in a capture on a system listed as **Full** in the
  [README](README.md#where-hiding-works), while the shutter says it is hidden
- Covered text leaking into the page list, search, clipboard history or a capture
- Reading a locked page, its images or its text in search without the password or a recovery code
- Reading the notes file on Windows from another user account or computer
- An imported `.robznote` file that runs code, reads other files or overwrites existing notes
- An update that installs without a valid signature

## Known limits

These are documented behavior, not vulnerabilities:

- Hiding is not a lock. It does not stop a camera pointed at the screen.
- Malware running in your account can see notes that are open. Locked pages are protected only while they are locked.
- On Linux and macOS the key of the notes file is in the same folder, protected by file permissions.
- Backup files are not encrypted, except for the locked pages inside them. A locked page you share is not locked in that
  file.
- The titles of locked pages stay visible in the list.
- Hiding is partial on macOS 15 and later, and does not work on Linux.
- File pickers belong to the operating system and are visible on stream.
