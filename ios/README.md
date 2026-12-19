# FallenPic iOS

Native SwiftUI companion app for **FallenPic** with automatic **Camera Uploads** (`PhotoKit` + background `URLSession`, `BGProcessingTask`, significant location wake, and an Apple Shortcuts `Sync FallenPic Photos` action).

## Build `.ipa` via GitHub Actions
Run **Actions → Build iOS IPA** to download the unsigned `FallenPic.ipa` artifact, then sign & install it on your iPhone (e.g., via Feather / SideStore / Xcode).

## Server setup
Set `FP_UPLOAD_KEY` in `.env` and mount your target upload folder to `/uploads` in `compose.yml`. In the iOS app, tap the floating ☁️ button, enter your FallenPic URL and `FP_UPLOAD_KEY`, and test the connection.
