# Security Specification — AutoTube Studio Firestore

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every user document (`/users/{userId}`), project (`/users/{userId}/projects/{projectId}`), calendar item, video package, and generated AI asset belongs strictly to one authenticated, email-verified Google user (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. **Master Gate Relational Integrity**: Subcollections under a project (`calendarItems`, `packages`) cannot be created, read individually, or updated unless the parent `/users/{userId}/projects/{projectId}` document exists and belongs to `request.auth.uid`.
3. **Immutability & Server Timestamps**: `ownerId`, `uid`, `id`, `projectId`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must strictly equal `request.time`.
4. **No Oversized Payloads / ID Poisoning**: Every document ID must match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), every string is length-bounded, and every list is size-bounded to protect against 1MB limit errors and abuse.
5. **No Blanket Reads or Client Query Delegation**: `allow list` rules strictly enforce `existing().ownerId == request.auth.uid` (and `existing().projectId == projectId` for project subcollections) directly in Firestore rules without `get()` lookups.
6. **Plan Tier Enum Isolation**: User `accountPlan` and `planSource` on `/users/{userId}` are strictly constrained to allowlisted enums (`standard|plus|pro` and `claims|manual|default`).

## 2. "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Cross-user read**: Authenticated user `userB` requests `get /users/userA/projects/default`.
2. **Unverified email spoof**: Token with `email_verified: false` attempts `create /users/userA`.
3. **Owner UID spoofing on create**: `userA` attempts `create /users/userA/projects/proj1` with `ownerId: "userB"`.
4. **Ghost/Shadow field injection**: `userA` attempts `create /users/userA/projects/proj1` with extra field `isAdmin: true`.
5. **Client timestamp forgery**: `userA` attempts `create /users/userA/projects/proj1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
6. **Immutable field mutation on update**: `userA` attempts `update /users/userA/projects/proj1` modifying `ownerId` or `createdAt`.
7. **Orphaned subcollection write**: `userA` attempts `create /users/userA/projects/nonexistent/calendarItems/item1` without parent project doc.
8. **ID poisoning (invalid characters)**: `userA` attempts `create /users/userA/projects/../../etc/passwd` or >128 chars ID.
9. **Oversized list injection**: `userA` sends `channels` array with 26+ elements (> max 25).
10. **Type poisoning on whitelisted update key**: `userA` sends `update /users/userA/projects/proj1` with `name: 12345` (non-string) or `name: ""` (empty).
11. **Blanket list scraping**: `userB` runs collection query on `/users` or `/users/userA/projects`.
12. **Oversized dataUrl injection**: `userA` writes `assets/{assetId}` with `dataUrl.size() > 850000`.
