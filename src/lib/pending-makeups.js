// One pending return per learner and course. Historical marks remain available
// for attendance totals even after the learner returns to class.
export function pendingMakeups({ sessions = [], records = [], makeups = [], enrollments = [], through = '9999-12-31' }) {
  const sessionMap = new Map(sessions.filter(item => item.status === 'held' && item.session_date <= through).map(item => [item.id, item]))
  const enrollmentMap = new Map(enrollments.filter(item => item.status === undefined || item.status === 'inscrit').map(item => [item.id, item]))
  const recordMap = new Map(records.map(item => [item.id, item]))
  const groupKey = (record, session) => `${record.student_id}:${session.intake_id}:${session.formation_id}`
  const timeOf = session => `${session.session_date}T${String(session.scheduled_start || '00:00:00').slice(0, 8)}`
  const returns = new Map()
  const rememberReturn = (key, time) => returns.set(key, time > (returns.get(key) || '') ? time : returns.get(key))
  for (const record of records) {
    const session = sessionMap.get(record.session_id)
    if (session && ['present', 'late'].includes(record.status)) rememberReturn(groupKey(record, session), timeOf(session))
  }
  const completed = new Set()
  for (const makeup of makeups) {
    if (!makeup.completed_on || makeup.completed_on > through) continue
    const record = recordMap.get(makeup.attendance_record_id)
    const session = record && sessionMap.get(record.session_id)
    if (!session) continue
    completed.add(record.id)
    // Use the recorded time for same-day courses, and the end of the day for
    // older entries whose completion date was entered retrospectively.
    const created = makeup.created_at && new Date(makeup.created_at)
    const localTime = created && !Number.isNaN(created.getTime()) ? new Date(created.getTime() + 3600000).toISOString().slice(0, 19) : ''
    const time = localTime.startsWith(makeup.completed_on) ? localTime : `${makeup.completed_on}T23:59:59`
    rememberReturn(groupKey(record, session), time)
  }
  const groups = new Map()
  for (const record of records) {
    const session = sessionMap.get(record.session_id)
    const enrollment = enrollmentMap.get(record.enrollment_id)
    if (!session || !enrollment || record.status !== 'absent' || completed.has(record.id)) continue
    if (timeOf(session) <= (returns.get(groupKey(record, session)) || '')) continue
    const key = groupKey(record, session)
    let group = groups.get(key)
    if (!group) {
      group = { ...record, enrollment, formation_id: session.formation_id, intake_id: session.intake_id, recordIds: [], absences: [], firstDate: session.session_date, lastDate: session.session_date }
      groups.set(key, group)
    }
    group.recordIds.push(record.id)
    group.absences.push({ ...record, session })
    group.firstDate = session.session_date < group.firstDate ? session.session_date : group.firstDate
    group.lastDate = session.session_date > group.lastDate ? session.session_date : group.lastDate
  }
  return [...groups.values()].sort((a, b) => a.firstDate.localeCompare(b.firstDate) || a.student_id.localeCompare(b.student_id))
}
