# Account deletion

## Decision for the pitch

Keep the operator-managed procedure in the [README](../README.md#operator-managed-account-deletion). Account deletion requires a verified support request. The application already lets a member leave a space and lets the last member finish deleting its gallery. Those actions leave the login account in place.

A departing member's confirmed photos stay in the shared gallery when the partner remains. After Auth deletion, `photos.uploaded_by` becomes `null`. The member must be told before confirmation that their partner keeps the shared photos. A final departure deletes the entire space and gallery. [Team discussion](https://github.com/ChargingCrystal/ONS/issues/33)

## Order of operations

1. Verify the requester and confirm what happens to the shared gallery. Use the existing leave flow with the requester's session where possible. If it returns `202`, wait until `retryAt` and finish space deletion before deleting the login account.
2. Verify whether the account owns objects in Supabase Storage. Resolve ownership for confirmed photos the remaining partner keeps. Check for pending uploads and outstanding signed links that could create more objects. Remove abandoned files through the Storage API after the link and transfer window have closed.
3. Delete the verified account through Supabase Auth. Account deletion ends session refresh. Already-issued access tokens can remain valid until expiry, so finish membership and shared-data access removal first.
4. Verify that the account is gone, that the remaining partner can still use their space and gallery, and that final departure left no gallery objects behind. [Supabase Auth user management](https://supabase.com/docs/guides/auth/managing-user-data#deleting-users) · [Storage object removal](https://supabase.com/docs/guides/storage/management/delete-objects)

## Self-service option after the pitch

A Supabase Edge Function could use the Auth Admin API after the application has completed the leave and Storage steps. Keep the administrative credential in the isolated Supabase environment. Require recent authentication and explicit confirmation. Derive the target account from the validated session so the client never chooses the account to delete.

Record one deletion request per account and block new pairing and upload links during cleanup. Persist enough state to resume safely after a Storage failure, a `202` wait, or a successful delete whose HTTP response was lost. Show the pending state and recoverable errors in the client. Clear the local session on verified completion. [Supabase Auth Admin API](https://supabase.com/docs/reference/javascript/auth-admin-deleteuser)

## Required Storage check before implementation

On a disposable Supabase stack, create two users and a shared space. Upload and confirm a photo owned by the departing user. Use a supported Storage operation to reassign ownership or transfer the file to the remaining partner. Verify the resulting owner, the photo metadata and signed access through the gallery, and byte-for-byte preservation. Confirm that there is no duplicate object or obsolete path after cleanup, and that Supabase Auth can then delete the original owner. Repeat the check with a late upload from an already-issued link.

Direct edits to `storage.objects` only change metadata. They can leave files in the bucket. If the supported Storage operation cannot preserve the shared photo through Auth deletion, return to the team for a policy decision before building self-service. [Supabase Storage ownership](https://supabase.com/docs/guides/storage/security/ownership) · [Storage schema](https://supabase.com/docs/guides/storage/schema/design)
