<?php

namespace App\Accounts;

use App\Audit\Audit;
use App\Enums\SiteRole;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** Accounts made without an invitation email. App\People\Accounts::invite() makes the others. Callers authorise first. */
final class NewAccount
{
    /**
     * With a password the person can sign in at once, so whoever makes the account answers for the address.
     * Without one, nobody can sign in until an invitation is sent from the list of users.
     */
    public static function create(string $name, string $email, SiteRole $role, #[\SensitiveParameter] ?string $password = null, bool $mustChange = false): User
    {
        return DB::transaction(function () use ($name, $email, $role, $password, $mustChange) {
            $user = new User(['name' => $name, 'email' => Str::lower($email)]);
            $user->forceFill([
                'password' => $password ?? Str::random(64),
                'site_role' => $role,
                'email_verified_at' => $password === null ? null : now(),
                'must_change_password' => $mustChange,
            ])->save();
            Audit::log('user.created', $user, data: ['role' => $role->value]);

            return $user;
        });
    }
}
