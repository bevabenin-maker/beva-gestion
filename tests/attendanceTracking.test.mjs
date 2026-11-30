import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const migration = read('../supabase/migrations/20261104143641_add_attendance_tracking.sql')
const edge = read('../supabase/functions/beva-attendance/index.ts')
const portal = read('../src/components/teacher-portal.jsx')
const configuration = read('../src/screens/configuration.jsx')
const app = read('../src/App.jsx')
const chrome = read('../src/components/app-chrome.jsx')
const css = read('../src/app.css')

// Un seul compte par formation, secrets inaccessibles aux rôles du navigateur.
assert.match(migration, /formation_id uuid not null unique references public\.formations/)
assert.match(migration, /revoke all on public\.teacher_account_credentials from anon, authenticated/)
assert.match(migration, /revoke all on public\.teacher_access_sessions from anon, authenticated/)
assert.match(migration, /alter table public\.attendance_records enable row level security/)

// 3 séances obligatoires pour l'anglais, 2 pour chaque autre formation.
assert.equal((migration.match(/\('anglais',/g) || []).length, 3)
for (const key of ['japonais', 'montage', 'graph', 'intelligence']) {
  assert.equal((migration.match(new RegExp(`\\('${key}',`, 'g')) || []).length, 2)
}
assert.doesNotMatch(migration, /Classe B/)

// Le professeur coche les présents; le serveur déduit les absents actifs.
assert.match(edge, /presentEnrollmentIds/)
assert.match(edge, /status: present \? \(lateIds\.has\(enrollment\.id\) \? "late" : "present"\) : "absent"/)
assert.match(edge, /status: "cancelled"/)
assert.match(edge, /delete\(\)\.eq\("session_id", attendanceSession\.id\)/)
assert.match(portal, /Les .* autres seront marqués absents, non prévenus et sans motif/)
assert.match(portal, /Cours non tenu/)
assert.match(portal, /Rattrapage effectué aujourd’hui/)
assert.match(portal, /Ces séances ne sont pas comptées comme des absences/)
assert.match(portal, /function toggleAllPresent\(\)/)
assert.match(portal, /allPresent\?'Tout désélectionner':'Tout le monde est présent'/)
assert.match(portal, /if\(allPresent\)\{setPresentIds\(new Set\(\)\);setLateIds\(new Set\(\)\)/)

// Deux portes d'entrée séparées, et la présence reste utilisable sur téléphone.
assert.match(app, /Personnel BEVA/)
assert.match(app, /Professeur/)
assert.match(chrome, /attendance: \{ label: tr\('Présences'/)
assert.match(css, /grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/)

// La configuration professeur expose l'état global et des contrôles accessibles.
assert.match(configuration, /readyCount/)
assert.match(configuration, /Piloter les accès professeurs/)
assert.match(configuration, /Afficher le mot de passe/)
assert.match(configuration, /type=\{isVisible\?'text':'password'\}/)
assert.match(configuration, /Finaliser cet accès/)
assert.match(css, /\.teacher-access-overview/)
assert.match(css, /@media\(max-width:720px\).*\.teacher-access-row\{grid-template-columns:1fr\}/s)

console.log('Test suivi des présences : OK')

// Pending returns are grouped by learner/course and cleared by a later return.
const { pendingMakeups } = await import('../src/lib/pending-makeups.js')
const enrollments = [{id:'e',student_id:'s',formation_id:'f',status:'inscrit'}, {id:'j',student_id:'s',formation_id:'j',status:'inscrit'}]
const session = (id,date,formation='f',start='10:00:00') => ({id,intake_id:'i',formation_id:formation,session_date:date,scheduled_start:start,status:'held'})
const record = (id,session_id,status='absent',enrollment_id='e') => ({id,student_id:'s',enrollment_id,session_id,status})
const sessions = [session('a','2026-10-01'),session('b','2026-10-03'),session('c','2026-10-05'),session('d','2026-10-08'),session('j','2026-10-04','j')]
const records = [record('a','a'),record('b','b')]
const pending = (rows=records,makeups=[],allSessions=sessions) => pendingMakeups({sessions:allSessions,records:rows,makeups,enrollments})
assert.equal(pending().length,1)
assert.deepEqual(pending()[0].recordIds,['a','b'])
assert.equal(pending([...records,record('c','c','present')]).length,0)
assert.equal(pending([...records,record('c','c','late')]).length,0)
assert.deepEqual(pending([...records,record('c','c','present'),record('d','d')])[0].recordIds,['d'])
assert.equal(pending(records,[{attendance_record_id:'a',completed_on:'2026-10-04'}]).length,0)
assert.deepEqual(pending([...records,record('d','d')],[{attendance_record_id:'a',completed_on:'2026-10-04'}])[0].recordIds,['d'])
assert.equal(pending([...records,record('j','j','present','j')]).length,1,'Another course does not clear this course')
assert.equal(pending([...records,record('j','j','absent','j')]).length,2)
assert.equal(pending(records,[],sessions.map(row=>row.id==='b'?{...row,status:'cancelled'}:row))[0].recordIds.length,1)
assert.equal(pendingMakeups({sessions,records,enrollments:enrollments.map(row=>({...row,status:'disponible'}))}).length,0)
assert.equal(pendingMakeups({sessions,records:[...records,record('c','c','present')],enrollments,through:'2026-10-04'}).length,1,'Historical cutoff ignores future attendance')
const sameDaySessions = [session('m','2026-10-04','f','10:00:00'),session('n','2026-10-04','f','19:00:00')]
const sameDayRecords = [record('m','m'),record('n','n')]
assert.deepEqual(pending(sameDayRecords,[{attendance_record_id:'m',completed_on:'2026-10-04',created_at:'2026-10-04T12:00:00Z'}],sameDaySessions)[0].recordIds,['n'])
assert.equal(pendingMakeups({}).length,0)
console.log('Rattrapages : doublons, reprise, retards, nouveaux incidents et formations vérifiés.')

// A single checkbox resolves every pending absence in that course, and ignores
// record IDs outside the authenticated teacher's context.
const { transformWithEsbuild } = await import('vite')
const { runInNewContext } = await import('node:vm')
const context = { openAbsences: [{id:'a',recordIds:['a','b']}] }
let savedRows
const sandbox = {
  Deno: {env:{get:()=>''},serve:()=>{}},
  createClient:()=>({from:()=>({upsert:async rows=>{savedRows=rows;return {error:null}}})}),
  TextEncoder, Response, Uint8Array, Date, Set, Map,
  testContext:context,
}
const compiled = await transformWithEsbuild(edge.replace(/^import .*\n/gm,''), 'attendance.ts', {loader:'ts',format:'cjs'})
runInNewContext(compiled.code + `\nrequireTeacher = async () => ({account:{id:'teacher'}}); buildContext = async () => testContext; globalThis.finish = completeMakeups;`, sandbox)
await sandbox.finish({}, {attendanceRecordIds:['a','outside-course']})
assert.deepEqual(Array.from(savedRows,row=>row.attendance_record_id),['a','b'])
assert.ok(savedRows.every(row=>row.recorded_by_teacher_account_id==='teacher'))
await assert.rejects(()=>sandbox.finish({}, {attendanceRecordIds:['outside-course']}), /NO_MAKEUP_SELECTED/)
console.log('Confirmation rattrapage : résolution groupée et périmètre professeur vérifiés.')
