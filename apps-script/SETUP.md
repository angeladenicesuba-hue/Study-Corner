# Study Corner sheet setup

One-time setup, about 10 minutes. You need the Google account that owns the shop's Google Sheet. Keep the Sheet private: do not share it with "Anyone with the link" — share it only with people who should see customer data.

## 1. Install the script

1. Open your Google Sheet (either an existing Sheet with your Registration Form, or a brand-new blank Sheet).
2. Click **Extensions > Apps Script**. A new tab opens with a file called `Code.gs`.
3. Delete everything in `Code.gs`, then paste the whole contents of `apps-script/Code.gs` from this repo. Click the disk icon to **Save**.
4. Set the secret token:
   1. Click the gear icon (**Project Settings**) on the left.
   2. Scroll to **Script Properties** and click **Add script property**.
   3. Property: `SYNC_TOKEN`. Value: a long random password (at least 24 characters, letters and numbers). Click **Save script properties**.
   4. Keep a copy of the token somewhere safe. You will enter it into the app once. Anyone who has the token can read and write your data, so never post it in chat, email, or a screenshot.

## 2. Choose your setup path

Reload the Google Sheet tab so the **Study Corner** menu appears in the top toolbar, then follow **A** or **B**:

### Option A: Existing Sheet + Google Form

- The script auto-detects localized and renamed Form tabs (such as `Form Responses 1` or `Mga Tugon sa Form 1`).
- In the Google Sheet menu, click **Study Corner > Setup Tabs & Trigger (Keep Existing Form)** and approve the permission prompt (**Advanced > Go to project (unsafe) > Allow**). This creates the app tabs (`Students`, `Visits`, `Sales`, etc.), ensures a `Student No.` column, and installs the `onFormSubmit` trigger automatically.
- **Skip older responses (cutover start row):** To ignore older responses and start importing at a specific row (for example `603`), click **Study Corner > Set Form Start Row**, enter `603`, and click **OK** — or enter `603` when connecting inside the Study Corner app. All devices will start importing at row `603` and skip rows `2–602`.
- *(Optional)* If auto-detection ever needs an override, set `FORM_TAB` in Script Properties (or pick the Form tab in the Study Corner app's Sheet settings).

### Option B: Brand-new blank Sheet

1. In the Google Sheet menu, click **Study Corner > Setup New Form & All Tabs** and approve the permission prompt (**Advanced > Go to project (unsafe) > Allow**).
2. The script automatically creates a 6-field **Study Corner Registration** Google Form (`Full Name`, `Mobile Number`, `Email Address`, `School / Company`, `Suggestions / Improvements`, `Member Card No.`), links it to the Sheet, adds the `Student No.` column, creates all app tabs, and installs the `onFormSubmit` trigger.
3. Click **Study Corner > Show Connection Info** anytime to view the Form link, detected tab, start row, and trigger status.

## 3. Deploy the web app & connect

1. In Apps Script, click **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**.
2. Execute as: **Me**. Who has access: **Anyone**. ("Anyone" only means the link can be reached; every request is still rejected without `SYNC_TOKEN`.)
3. Click **Deploy** and copy the **Web app URL** (ends in `/exec`).
4. In the Study Corner app, open **Settings > Sheet**, paste the `/exec` URL and `SYNC_TOKEN` (plus optional start row, e.g. `603`), and click **Test & connect**.

## Updating an existing script

1. Paste the updated `apps-script/Code.gs` and click **Save**.
2. **Important:** Reload the Google Sheet and run a menu item once (e.g. **Study Corner > Show Connection Info** or **Setup Tabs & Trigger**) so Google lets you grant any new permissions (such as Forms and Triggers) before redeploying.
3. In Apps Script, click **Deploy > Manage deployments > pencil icon > Version: New version > Deploy**. The `/exec` link stays the same.

## Notes

- The script creates its app tabs (`Students`, `Visits`, `Sales`, and so on) automatically. Do not rename them. You can add your own columns to the right or reorder existing ones.
- The detected Form tab (e.g. `Mga Tugon sa Form 1` or `Form Responses 1`) is only read by the app, plus a `Student No.` column stamped on new rows (`>= FORM_START_ROW`).
- To change the token: edit `SYNC_TOKEN` in Script Properties, then enter the new one on every device.
- Test against a copy of your Sheet before connecting a live production Sheet for the first time.
