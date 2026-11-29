Mock sheet data for sync/merge tests. All people are fake; emails use example.com.

form_responses.csv: the Google Form responses tab, plus the `Student ID` column the Apps Script trigger fills in.
app_customers_existing.csv: customers already on a device before the first sheet sync.

Cases covered:
- Maria: same card SC-0001 + same mobile in a different format, short vs full name -> link.
- Juan: registered twice (case + +63 format differ) -> one student, flag duplicate.
- Jhon/John Paul Reyes: name typo, same mobile -> link by mobile.
- Kristine: mobile written as 63917... without + -> normalizes to 0917...
- Mark: only on device, not in Form -> pushed up as a new Students row.
