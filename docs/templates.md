# Template selection

The schedule editor searches active templates by name on the server.
Choose a profile first. Only templates supporting the selected profile’s harness appear in the results. Scrolling
or **Show more** loads another page; a failed page can be retried without losing
the current options. Changing the search or harness cancels old requests and restarts the list.

The configured default comes from schedule settings and is checked by exact name,
so it can be selected even when it is outside the first page. A new schedule uses
it only when active and compatible with the selected profile. Otherwise, choose an active template explicitly.
There is no automatic replacement with the first option.

Editing preserves the saved name independently of the loaded options. An inactive,
incompatible or removed template stays visible with an explanation but cannot be selected or
saved. A failed lookup is shown as unavailable, not as a missing record. Once a
template is chosen, its exact lookup must confirm compatibility before saving.
The backend checks it again because the catalog can change while the form is open.

Creating, editing and resuming schedules require an active, compatible template. A standalone
pause action and deletion remain available when the catalog is unavailable; a
pause combined with form edits still requires template validation.

Core accepts new sessions only for exact names of active templates in the database.
Deactivating or deleting a template does not affect sessions already accepted.
