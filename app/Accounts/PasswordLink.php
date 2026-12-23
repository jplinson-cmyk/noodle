<?php

namespace App\Accounts;

use App\Audit\Audit;
use App\Models\User;
use App\People\Accounts;
use App\Settings\SecurityChecks;
use Illuminate\Support\Facades\Password;

/** Emails somebody a link to choose their own password. Callers check the permission. */
class PasswordLink
{
    /**
     * Whether somebody who has to choose a new password does that through an emailed link, because a stranger may know the
     * old one. Not when the site sends no email, or when nobody but the administrator who made the account ever vouched
     * for the address: then the link might reach nobody.
     */
    public static function neededBy(User $person): bool
    {
        return SecurityChecks::mailWorks() && $person->email_verified_at > $person->created_at;
    }

    public static function send(User $person): void
    {
        // Someone who never joined has no password to forget, and only the invitation confirms their address.
        $person->hasVerifiedEmail()
            ? Password::sendResetLink(['email' => $person->email])
            : Accounts::resendInvitation($person);

        Audit::log('user.password_link_sent', $person);
    }
}
