export const STATUS = Object.freeze({
  NEW: "New",
  IN_PROGRESS: "In Progress",
  RESOLVED: "Resolved",
});
export const STATUS_LIST = Object.values(STATUS);

export const MANTIS_TYPE = Object.freeze({
  PROJECT: "Project",
  DEFECT: "Defect",
  QUESTION: "Question",
  ENHANCEMENT: "Enhancement",
  CHANGE_REQUEST: "Change Request",
  INCIDENT: "Incident",
});
export const MANTIS_TYPE_LIST = Object.values(MANTIS_TYPE);

// 1 MD = 8 giờ làm việc.
export const HOURS_PER_MD = 8;
