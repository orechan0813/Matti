export {
  createSchoolRegistrationWebhookBody,
  forwardSchoolRegistration,
  parseSchoolRegistration,
  SCHOOL_APPROVAL_INVITE_MAX_USES,
  SCHOOL_APPROVAL_INVITE_TTL_MS,
  schoolApprovalInviteExpiry
} from "../api/school-registration.ts";
export type { SchoolRegistration } from "../api/school-registration.ts";
