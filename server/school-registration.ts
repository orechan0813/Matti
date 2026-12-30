export {
  createSchoolRegistrationWebhookBody,
  forwardSchoolRegistration,
  parseSchoolRegistration,
  SCHOOL_APPROVAL_INVITE_MAX_USES,
  SCHOOL_APPROVAL_INVITE_TTL_MS,
  schoolApprovalInviteExpiry
} from "./school-registration-handler.ts";
export type { SchoolRegistration } from "./school-registration-handler.ts";
