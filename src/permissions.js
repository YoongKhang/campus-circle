'use strict';

/**
 * Who may delete a post or a comment: the person who wrote it, and any admin.
 *
 * The pages use this to decide whether to show "Delete", and the server uses it
 * again before deleting. Hiding a button protects nothing, because anyone can send
 * the form without it.
 */
function canDelete(user, item) {
  return user.role === 'admin' || item.user_id === user.user_id;
}

/** For the log: do they delete it as the person who wrote it, or as an admin? */
function actingAs(user, item) {
  return item.user_id === user.user_id ? 'owner' : 'admin';
}

module.exports = { canDelete, actingAs };
