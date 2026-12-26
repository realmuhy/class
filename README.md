# Class Hub

A dark, mobile-friendly hub for your class: Slides & PDFs (ملازم), Notes (ملاحظات), Exams (الامتحانات) and an Admin tab.
Everyone reads without logging in. Only your admin account can add, edit or delete.

Files: `index.html`, `styles.css`, `app.js`, `firebase-config.js`, `firestore.rules`.

## Preview on your computer

Opening `index.html` by double-click will not work (browsers block the scripts). Run this inside the folder:

    python -m http.server 8000

Then open http://localhost:8000. Until you add your keys, it shows sample content.

## Connect Firebase

1. Go to https://console.firebase.google.com and create a project. Stay on the free **Spark** plan. You do not need Google Analytics.
2. Add a **Web app** (the `</>` icon). Copy the `firebaseConfig` values into `firebase-config.js`.
3. In the same file, set `ADMIN_EMAIL` (lowercase) and `CLASS_NAME`.
4. Open **Firestore Database** and create a database in **production mode**. Pick a location near you; you cannot change it later.
5. In Firestore's **Rules** tab, paste all of `firestore.rules`, replace `you@example.com` with your admin email, and click **Publish**.
6. Open **Authentication**, click Get started, and enable **Email/Password**.
7. In **Authentication → Users**, click **Add user** with your admin email and a strong password.
8. Recommended: in **Authentication → Settings → User actions**, turn off **Enable create (sign-up)**, so nobody can register new accounts.
9. Open your site, go to the **Admin** tab, sign in, click **Send verification email**, open the link, then click **I have verified, continue**. You only do this once.

## Deploy to GitHub Pages

1. Create a GitHub account and a new **public** repository, for example `class-hub`.
2. Choose **Add file → Upload files**, drag in everything from this folder (the files themselves, not the folder), and commit.
3. Go to **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, then branch `main`, folder `/ (root)`, and **Save**.
4. After a minute or two your site is at `https://YOUR-USERNAME.github.io/class-hub/`. Share that link with your class.
5. In Firebase, go to **Authentication → Settings → Authorized domains** and add `YOUR-USERNAME.github.io`.

**Netlify instead:** open https://app.netlify.com/drop, drag the folder in, sign in to keep the site, then add your `*.netlify.app` domain to Authorized domains.

## Adding PDFs and slides

In **Admin → Slides & PDFs**, pick the subject box, then add the title and link. To rename or add boxes, edit the `SUBJECTS` list near the top of `app.js`. If you change a box's `name` after adding files, edit those files and pick the box again.

The app stores links, not files, because Firebase's file storage requires the paid Blaze plan.

- **Google Drive (easiest):** upload, then Share → General access → **Anyone with the link** (Viewer). Paste the link. The app adds a Download button.
- **In your repository:** upload the file to a `files` folder and paste `files/lecture3.pdf` as the link. Keep file names simple. GitHub's web upload is limited to 25 MB per file.

Only share material you are allowed to share, especially in a public repository.

## Good to know

- The keys in `firebase-config.js` are meant to be public. Your data is protected by the security rules, so never loosen them to `allow write: if true`.
- Exam times are entered and shown in each device's local time zone.
- An exam moves to "Finished" 3 hours after it starts.
- The free plan has daily read and write limits. If the site stops loading late in the day, check **Firestore → Usage**.
- To change the admin email, update it in both `firebase-config.js` and the published rules.
