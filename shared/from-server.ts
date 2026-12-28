/** Every address that the server answers itself, in the `http` of a module. Any other one is a page of the program in the browser. */
const addresses = [
  '(api|files|quiz-files|site-images|lti|calendar/feed)/.*',
  'account/data/\\d+',
  'backups/\\d+/download',
  'activities/\\d+/(open|launch|.+/(download|worksheet|export))',
  'courses/\\d+/(grades|reports/completion)/export',
  'calendar/export/download',
  'user/files/download',
  'admin/audit/export',
]

export const fromServer = new RegExp(`^/(${addresses.join('|')})(\\?|$)`)
