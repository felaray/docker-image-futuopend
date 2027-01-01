# Changelog

All notable changes to this project will be documented in this file.

---

## Unreleased

### Added
- Web page at `/` to enter the account and password. The login is saved to `/data` once it works, and then the page is locked
- State `SETUP_REQUIRED` (-4); `FUTU_LOGIN_ACCOUNT` and `FUTU_LOGIN_PWD_MD5` are now optional
- Graphic verification code: open `/captcha` in a browser to see the image and submit the code
- `chances_left` in the status response, and the states `REQUESTING_GRAPHIC_CODE` (4) and `LOGIN_FAILED` (-3)

### Fixed
- A refused account or password no longer restarts FutuOpenD at once, which used up the login tries
- Other restarts now wait 5 seconds, doubled each time up to 5 minutes; 3 login failures in a row stop them
- Verification codes may only hold letters and digits, so a line break can no longer inject a console command
- POST requests from pages of other sites are refused

### Changed
- Upgraded FutuOpenD to **v10.14.7408**
- **Breaking:** replaced the WebSocket on port 8000 with a REST API for status checks, initialization, and SMS verification code submission

---

## [10.3.6308] - 2026-04-16

### Changed
- Upgraded FutuOpenD to **v10.3.6308** (official release 2026/04/16)
- Migrated base OS from **Ubuntu 16.04** to **Ubuntu 18.04** (following official download URL change)
- Replaced custom `ostai/ubuntu-node` base image with official `ubuntu:18.04` + inline Node.js 16 installation — no external base image dependency
- Published Docker image under **`felaray/futuopend`** namespace

---

## [9.4.5418]

### Changed
- Upgraded FutuOpenD to v9.4.5418

---

## [9.4.5408]

### Changed
- Upgraded FutuOpenD to v9.4.5408

---

## [9.3.5308]

### Changed
- Upgraded FutuOpenD to v9.3.5308

---

## [9.2.5208]

- Initial release with FutuOpenD v9.2.5208 on Ubuntu 16.04
