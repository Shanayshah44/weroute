export type Role = 'owner' | 'admin' | 'member';
export type MemberStatus = 'active' | 'pending';

const isAdmin = (role: Role) => role === 'owner' || role === 'admin';

/**
 * Authorization matrix for group actions. All checks assume the actor is an *active* member.
 *
 * | action                          | owner | admin          | member |
 * |---------------------------------|-------|----------------|--------|
 * | view map / share location       |  yes  | yes            | yes    |
 * | edit settings, rotate join code |  yes  | yes            | no     |
 * | approve / reject join requests  |  yes  | yes            | no     |
 * | remove or ban a member          |  yes  | members only   | no     |
 * | promote / demote admins         |  yes  | no             | no     |
 * | transfer ownership, delete      |  yes  | no             | no     |
 */
export const policy = {
  manageSettings: (actor: Role) => isAdmin(actor),
  rotateCode: (actor: Role) => isAdmin(actor),
  approveMembers: (actor: Role) => isAdmin(actor),
  viewBans: (actor: Role) => isAdmin(actor),
  removeMember: (actor: Role, target: Role) =>
    actor === 'owner' ? target !== 'owner' : actor === 'admin' ? target === 'member' : false,
  changeRole: (actor: Role) => actor === 'owner',
  transferOwnership: (actor: Role) => actor === 'owner',
  deleteGroup: (actor: Role) => actor === 'owner',
  seePendingMembers: (actor: Role) => isAdmin(actor),
};
