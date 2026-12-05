# Study Corner sheet setup

One-time setup, about 5 minutes. You need the Google account that owns the shop's Google Sheet. Keep the Sheet private: do not share it with "Anyone with the link". Share it only with people who should see customer data.

The app walks you through the same steps in **Settings > Sheet**.

## 1. Paste the script

1. Open your Google Sheet: the one your Registration Form already saves to, or a brand-new blank Sheet.
2. Click **Extensions > Apps Script**. A tab opens with a file called `Code.gs`.
3. Delete everything in `Code.gs`, paste the whole of `apps-script/Code.gs` (the app's **Copy script** button copies it), and click the disk icon to **Save**.

## 2. Publish it

1. In Apps Script, click **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**.
2. Execute as: **Me**. Who has access: **Anyone**. ("Anyone" only means the link can be reached. Every request is refused without the secret token.)
3. Click **Deploy**.

## 3. Run setup and copy the code

1. Go back to the Sheet tab and reload it. A **Study Corner** menu appears.
2. Click **Study Corner > Set up Study Corner**. When Google asks, pick your account, click **Advanced > Go to project (unsafe) > Allow**, then click the menu item again.
3. Setup adds the app tabs (`Students`, `Visits`, `Sales` and so on), the `Student No.` column, the form trigger and a secret token. It makes a **Study Corner Registration** form only when the Sheet has no form yet, so an existing form and its responses are kept.
4. A box shows your **connection code**. Press **Copy code**. Keep it secret: anyone who has it can read and change the Sheet.

## 4. Connect each device

In the Study Corner app, open **Settings > Sheet**, paste the connection code (and an optional start row, such as `603`, to skip older responses), and press **Test & connect**.

Lost the code? Click **Study Corner > Show connection code** in the Sheet.

## Changing the registration form

Click **Study Corner > Edit registration form**. You can change the theme, colors, header image, descriptions and add questions freely. Keep these questions so the app can read them:

| Keep a question for | Titles the app understands |
|---|---|
| Name | Full Name, Name, Student Name, Customer Name |
| Mobile | Mobile Number, Mobile No., Contact No., Phone Number, Cellphone Number |
| Email | Email Address, Email |
| School | School / Company, School, Company, University, Affiliation |
| Member card | Member Card No., Card No., Membership Card |
| Suggestions | Suggestions / Improvements, Comments, Feedback, Remarks |

Extra questions stay in the Sheet; the app lists them as ignored columns. To start over with a fresh form, use **Study Corner > Make a new registration form** (the old form keeps its responses but stops feeding the app).

## Other menu items

- **Set form start row**: ignore older responses and import from a row (for example `603`) on every device.

## Updating an existing script

1. Paste the updated `apps-script/Code.gs` and click **Save**.
2. Reload the Sheet and run **Study Corner > Set up Study Corner** once, so Google lets you grant any new permissions.
3. In Apps Script, click **Deploy > Manage deployments > pencil icon > Version: New version > Deploy**. The link stays the same, so devices stay connected.

## Notes

- Do not rename the app tabs. You can add your own columns to the right or reorder existing ones.
- The Form tab (for example `Mga Tugon sa Form 1` or `Form Responses 1`) is only read by the app, plus a `Student No.` column stamped on new rows.
- Several people can submit the form at the same moment: each response becomes its own student, even when friends give the same phone number.
- To change the token: edit `SYNC_TOKEN` in Apps Script **Project Settings > Script Properties**, then connect every device again with the new code.
- Test against a copy of your Sheet before connecting a live Sheet for the first time.
