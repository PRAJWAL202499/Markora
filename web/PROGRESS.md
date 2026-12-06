# web progress — current snapshot
Status: NOT STARTED; documentation scaffold only.
Current branch: client-foundation (based on origin/prajwal at 3e69e5d)
Completed: Reviewed the supplied A3 contract handoff and confirmed client design compatibility.
Verified checks: A3_API_SYNC.patch passes git apply --check against this checkout. All 64 routes retained; auth, shifts/employees, and reports/notifications/Dropbox sections match the checked-in baseline. Node.js reproduced the signing vector SHA-256, verified the P-256 signature, and rejected the tampered work date.
Ready endpoints / screens: none
Changed files: web/PROGRESS.md only.
Next task: B1 scaffolding and mock-backed auth and employee list once the B1-relevant A1/A2 contract is confirmed.
Integration handoff: The supplied approved A3 contract is in the workspace docs/ directory. Flutter uses actionWorkDates and signs the selected workDate in the seven-line payload. React kiosk pairs with credentialed requests and hides expired QR codes using server expiry. Android and browser integration remain untested.
Blockers: Await the backend owner's synchronized contract commit and canonical signing fixture in the repo. The supplied A3 snapshot carries starter A1/A2 sections.
Contract changes: none in this checkout.
Update after every task; keep this snapshot concise. Git preserves earlier versions.
