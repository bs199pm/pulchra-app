import {COMMUNITY_ADMIN_ERRORS, CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';
export const COMMUNITY_INFRASTRUCTURE_ERRORS: Record<CommunityAdminErrorCode,string> = {
  ...COMMUNITY_ADMIN_ERRORS,
  activation_required:'Community storage and networking are not available yet.',
  conflict:'The community settings or your access changed. Reload and review your changes before saving again.',
  invalid_input:'Check the community storage settings.',
  role_in_use:'This operation is not available.',
  limit:'The community storage policy limit has been reached.',
  unavailable:'Community storage and networking could not be reached. Try again.',
};
