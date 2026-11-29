# Study Corner sheet setup

One-time setup, about 10 minutes. You need the Google account that owns the shop's Google Sheet (the one the Google Form writes to).

1. Open the Google Sheet. Keep it private: do not share it with "Anyone with the link". Share it only with people who should see customer data.
2. Click **Extensions > Apps Script**. A new tab opens with a file called `Code.gs`.
3. Delete everything in `Code.gs`, then paste the whole contents of `apps-script/Code.gs` from this repo. Click the disk icon to save.
4. Set the secret token:
   1. Click the gear icon (**Project Settings**) on the left.
   2. Scroll to **Script Properties** and click **Add script property**.
   3. Property: `SYNC_TOKEN`. Value: a long random password (at least 24 characters, letters and numbers). Click **Save script properties**.
   4. Keep a copy of the token somewhere safe. You will type it into the app once. Anyone who has the token can read and write your data, so never post it in chat, email, or a screenshot.
5. Add the form trigger (this gives every new form response its Student No.):
   1. Click the clock icon (**Triggers**) on the left, then **Add Trigger**.
   2. Function: `onFormSubmit`. Event source: **From spreadsheet**. Event type: **On form submit**. Click **Save**.
   3. Google asks you to allow access. Choose your account, click **Advanced**, then **Go to project (unsafe)**, then **Allow**. This is your own script, the warning is normal.
6. Deploy the web app:
   1. Click **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**.
   2. Execute as: **Me**. Who has access: **Anyone**. ("Anyone" only means the link can be reached; every request is still rejected without the token.)
   3. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.
7. In the Study Corner app, open the Sheet screen, paste the `/exec` link and the token, and press Connect.

## After changing the script

Paste the new code, then **Deploy > Manage deployments > pencil icon > Version: New version > Deploy**. The `/exec` link stays the same.

## Notes

- The script creates its tabs (Students, Visits, Sales, and so on) on first sync. Do not rename them. You can add your own columns to the right or reorder existing ones.
- The Form tab (`Form Responses 1`) is only read by the app. The script adds a `Student No.` column to it.
- To change the token: edit `SYNC_TOKEN` in Script Properties, then enter the new one in every device.
- Not tested against a real sheet yet. Run a first sync with a test sheet copy before using the live one.
