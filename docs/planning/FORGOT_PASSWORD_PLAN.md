# Forgot password: plan

Status: decided and being built (2026-12-09). Release: 1.2.1.

## The problem

Today a person who forgets their password can only ask an administrator to reset it
(Users page, "Reset password"). That works for staff. It does **not** work when the
administrator forgets their own password and nobody else can reset it: the store is
locked out of its own data.

## Key decision: a recovery key, not email

StorePro runs on one shop computer and often has no internet. It has no email server
and users have no email address. So an email link or code is not possible.

The offline answer is a **recovery key**: a long random code made once, shown once,
and kept on paper by the owner. Typing it lets an administrator choose a new password.

| Who forgot | How they get back in |
|---|---|
| Cashier, manager, inventory operator | Click "Forgot password?" on the sign-in screen. It tells them to ask an administrator, who uses Users, then Reset password (already exists). |
| Administrator | Click "Forgot password?", type username, recovery key and a new password. |

Only administrator accounts get a recovery key. Other roles have an administrator above
them, so a key for them adds risk and little value.

## Rules (security)

1. The key is 24 characters from an alphabet without look-alike letters (no 0/O, 1/I/L),
   shown as six groups of four, e.g. `7KQM-2XWD-...`. About 120 bits, so it can't be guessed.
2. Only a **scrypt hash** of the key is saved (same hasher as passwords). The key itself is
   shown one time, on creation, and never again.
3. **One key per administrator.** Making a new key replaces the old one.
4. The key works **once**. After a successful reset it is deleted, the sign-in block for that
   username is lifted, and the administrator is asked to make a new key after signing in.
5. Wrong tries are **slowed down** like sign-in (same throttle, separate counter), so the key
   can't be guessed by repeating.
6. The error never says whether the username exists: "The username or recovery key is
   incorrect." Time taken is the same for unknown usernames.
7. Making a key needs the administrator's **current password**, so someone at an unlocked
   computer can't quietly create one.
8. Everything is written to the audit log: key created, reset done, reset failed.
9. A reset does **not** sign anyone in. The person signs in with the new password.
10. Resetting does not set "must change password": the person just chose it.

## Pieces

| ID | Task | Where |
|---|---|---|
| FP-01 | This plan | `docs/planning/FORGOT_PASSWORD_PLAN.md` |
| FP-02 | Database table `recovery_keys` (migration 0024) | `src/main/db/migrations` |
| FP-03 | Key making and checking, reset service, 3 new channels, audit labels | `src/main/auth`, `src/main/ipc`, `src/shared` |
| FP-04 | "Forgot password?" screen on sign-in; key dialog (Users page and account menu); reminder banner for administrators without a key | `src/renderer/src/auth`, `layout`, `pages` |
| FP-05 | Tests: service, access rules, screens | next to each file |
| FP-06 | Docs: changelog, user guide, release notes | `CHANGELOG.md`, `docs/` |

## New channels

| Channel | Who | Does |
|---|---|---|
| `auth:reset-with-recovery-key` | Public (nobody signed in) | username + key + new password, sets the password |
| `auth:get-recovery-key-status` | Signed in | says if this administrator has a key, and when it was made |
| `auth:create-recovery-key` | Signed in, administrator | needs current password, returns the new key once |

## Not in this release

- Email or SMS codes (needs internet and an email address on each user).
- Recovery keys for non-administrators.
- A way to recover if the key is lost **and** the password is forgotten. Then the shop
  must restore a backup made while the old password still worked, or contact support.
  The banner and the setup advice exist to make that rare.

## Setup (FP-07, decided 2026-12-09)

First-run setup also makes the first key. After **Finish setup**, a "Save your recovery key"
screen shows the new administrator's key once, and the app opens only after they click "I have
saved it". The key is made with the password they just chose. If that fails, the app opens anyway
and the reminder asks for the key. The reminder still covers shops that already exist. If the app
is closed on that screen before the key is saved, the key is lost and the administrator makes a new
one from the account menu.
