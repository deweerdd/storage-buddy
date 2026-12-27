# Storage Buddy

Keep track of what's in your storage bins. Add a bin with its items and photos,
print its QR label, and scan the label with your phone to see or change what's inside.

It is a static site for GitHub Pages: no build step and no server. Bins and photos are
stored as files in a **separate, private** GitHub repo that you own.

## Set up

1. **Publish the site.** In this repo: Settings → Pages → Source "Deploy from a branch",
   branch `main`, folder `/ (root)`. It appears at `https://<your-name>.github.io/storage-buddy/`.
2. **Create a private repo** named `storage-buddy-data`. Leave it empty.
3. **Create a [fine-grained access token](https://github.com/settings/personal-access-tokens/new)**
   with access to only `storage-buddy-data`, and the permission Contents: Read and write.
4. Open the site and enter the repo name and the token.
5. On your phone, scan the code under Settings → Connect another device.

## Good to know

- Labels point to the site's address. Renaming this repo or moving the site breaks printed labels.
- The token is kept in the browser on each connected device. If a device is lost, delete the
  token on GitHub and connect your other devices with a new one.
- iPhones may clear a site's saved data after about a week of not visiting it. Let the phone
  save the token as a password, or scan the connect code again.
- Every change is a commit in the data repo, so earlier versions, including deleted photos, stay in its history.
- Someone who scans a label without being connected sees only the connect screen.

## Run locally

`python3 -m http.server`, then open <http://localhost:8000>.

`vendor/qrcode.js` is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT).
