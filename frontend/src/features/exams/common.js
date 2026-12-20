export const MARK_LABEL = { SCORED: 'Mark', ABSENT: 'Absent', EXEMPT: 'Exempt' };

export const PAPER_STATUS = {
  DRAFT: { tone: 'neutral', label: 'Draft' },
  SUBMITTED: { tone: 'warning', label: 'Submitted' },
  REVIEWED: { tone: 'warning', label: 'Reviewed' },
  APPROVED: { tone: 'success', label: 'Approved' },
  PUBLISHED: { tone: 'success', label: 'Published' },
};

export const SYNC_LABEL = {
  CONFIRMED: { tone: 'success', label: 'Synchronised' },
  PENDING: { tone: 'warning', label: 'Waiting to synchronise' },
  SYNCING: { tone: 'warning', label: 'Synchronising' },
  FAILED: { tone: 'warning', label: 'Will retry' },
  CONFLICTED: { tone: 'danger', label: 'Conflict – needs review' },
  REJECTED: { tone: 'danger', label: 'Not accepted' },
};

export const EXAM_TYPE_LABEL = {
  QUIZ: 'Quiz',
  ASSIGNMENT: 'Assignment',
  CONTINUOUS: 'Continuous assessment',
  MIDTERM: 'Midterm examination',
  FINAL: 'Final examination',
  SUPPLEMENTARY: 'Supplementary examination',
};

export const show = (v) => (v === null || v === undefined ? '—' : v);
