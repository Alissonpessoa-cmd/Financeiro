# Security Specification — Financial Sector Dashboard

## 1. Data Invariants
1. **Master Auth & Verified Email**: Unauthenticated users have zero read/write access to any business collection (`settings`, `collaborators`, `demands`, `completedLogs`, `comodatos`, `clients`, `users`, `admins`, `teamMembers`). Standard write/read access requires `request.auth != null && request.auth.token.email_verified == true`.
2. **RBAC Isolation**: Only Manager (`isAdmin()`, bootstrapped via `alissonpessoa123@hotmail.com` with `email_verified == true` or `/admins/{uid}`) may create/delete collaborators, demands, clients, logs, or comodatos, or edit dashboard configuration texts.
3. **Self-Assigned Role Prevention**: Users registering `/users/{userId}` can only create `role: 'colab'` unless they verify `isAdmin()`, and can never change `role` or immutable `uid`/`createdAt` after creation.
4. **PII Isolation**: User email is isolated in `/users/{userId}/private/info`, readable and writable strictly by `isOwner(userId)` or `isAdmin()`.
5. **Deletion Lock**: Only `isAdmin()` (Alisson) may execute `delete` on `comodatos`, `clients`, `completedLogs`, `demands`, or `collaborators`. Collaborators have zero delete permissions.
6. **Temporal Integrity**: All `createdAt` fields must equal `request.time` on create and stay equal to `existing().createdAt` on update; all `updatedAt` fields must equal `request.time` on create and update.
7. **Volumetric & Key Hardening**: Every string field enforces `.size() <= maxLength`; document IDs enforce `^[a-zA-Z0-9_\-]+$` (`<= 128`); `memberUids` arrays are bounded (`size() >= 1 && size() <= 25`); `hasAll` + `hasOnly` prevents shadow fields; `affectedKeys().hasOnly(...)` guards all update branches.

## 2. The "Dirty Dozen" Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated List**: `list /demands` with `auth = null`.
2. **Shadow Field Injection**: `create /comodatos/com-1` including all valid keys plus `"isVerified": true`.
3. **Spoofed Owner UID**: `create /clients/cli-1` with `ownerUid: "victim-uid"` != `request.auth.uid`.
4. **Email Verification Spoof**: Request with `auth.token.email = "alissonpessoa123@hotmail.com"` and `email_verified = false`.
5. **Privilege Escalation on User Profile**: Non-admin user creating `/users/{uid}` with `role: "manager"`.
6. **Self-Modification of Role**: Non-admin user updating `/users/{uid}` changing `role` from `"colab"` to `"manager"`.
7. **PII Cross-Read**: User B attempting `get /users/userA/private/info`.
8. **Unauthorized Delete on Comodato**: Non-admin collaborator attempting `delete /comodatos/com-1`.
9. **Unauthorized Delete on Client**: Non-admin collaborator attempting `delete /clients/cli-1`.
10. **ID Poisoning**: `create /demands/invalid$id*with/chars` or >128-char document ID.
11. **Oversized String ("Denial of Wallet")**: `create /clients/cli-2` with `descricao` of 5,000 chars (`> 200`).
12. **Client Timestamp Tampering / Immutable Field Mutation**: Updating `createdAt` or `ownerUid` or setting `updatedAt` to a past timestamp instead of `request.time`.
