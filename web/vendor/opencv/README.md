# OpenCV.js (official build)

`opencv.js` is the official OpenCV 5.1.0 JavaScript/WebAssembly build, copied here unchanged so the app
does not depend on a third-party npm repackage.

- Source: https://docs.opencv.org/5.1.0/opencv.js
- SHA-256: `efa9e76529df8bf21fd8256be99ee11add2c4ca60a76d76585d58c9cb8ea1f64`
- License: Apache 2.0 (`LICENSE`, from https://github.com/opencv/opencv/blob/5.1.0/LICENSE)

To upgrade: download the new version's `opencv.js` from docs.opencv.org/<version>/opencv.js, update the
version, URL and checksum here and in `package.json`, then run `npm test` (the floor plan parity and golden
tests must still pass) and `npm run audit:private`.
