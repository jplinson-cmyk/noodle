<?php

namespace App\People;

use App\Audit\Audit;
use App\Courses\Enrolments;
use App\Enums\SiteRole;
use App\Models\Enrolment;
use App\Models\User;
use App\Notifications\People\Invitation;
use App\Notifications\Profile\EmailChanged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** The only writer of other people's accounts. Callers authorise first. */
final class Accounts
{
    public const INVITATION_DAYS = 7;

    public static function invite(string $name, string $email, SiteRole $role): User
    {
        $user = DB::transaction(function () use ($name, $email, $role) {
            $user = new User(['name' => $name, 'email' => Str::lower($email)]);
            $user->forceFill(['password' => Str::random(64), 'site_role' => $role])->save();
            Audit::log('user.created', $user, data: ['role' => $role->value]);

            return $user;
        });

        $user->notify(new Invitation);

        return $user;
    }

    /** A new random password changes the invitation key, so every earlier link stops working. */
    public static function resendInvitation(User $user): void
    {
        $user->forceFill(['password' => Str::random(64)])->save();
        $user->notify(new Invitation);
    }

    public static function invitationUrl(User $user): string
    {
        return URL::temporarySignedRoute('invitations.show', now()->addDays(self::INVITATION_DAYS), [
            'user' => $user->id,
            'key' => self::invitationKey($user),
        ]);
    }

    public static function canAcceptInvitation(User $user, string $key): bool
    {
        return ! $user->hasVerifiedEmail()
            && ! $user->suspended_at
            && ! $user->erased_at
            && hash_equals(self::invitationKey($user), $key);
    }

    public static function acceptInvitation(User $user, #[\SensitiveParameter] string $password): void
    {
        $user->forceFill(['password' => $password, 'email_verified_at' => now()])->save();
    }

    public static function update(User $user, string $name, string $email): void
    {
        $oldEmail = $user->email;
        $wasVerified = $user->hasVerifiedEmail();

        $user->fill(['name' => $name, 'email' => Str::lower($email)]);

        if ($user->isDirty('email')) {
            $user->forceFill(['email_verified_at' => null]);
        }

        $user->save();

        if (! $user->wasChanged('email')) {
            return;
        }

        DB::table('password_reset_tokens')->where('email', $oldEmail)->delete();

        // Someone who never signed in still needs a link that lets them choose a password.
        if (! $wasVerified) {
            $user->notify(new Invitation);

            return;
        }

        $user->sendEmailVerificationNotification();
        Notification::route('mail', $oldEmail)->notify(new EmailChanged);
    }

    public static function changeRole(User $user, SiteRole $role): void
    {
        DB::transaction(function () use ($user, $role) {
            $old = $user->site_role;

            if ($old === $role) {
                return;
            }

            if ($role !== SiteRole::Member && $user->claimsAddress()) {
                throw ValidationException::withMessages(['account' => __('This person has not confirmed their email address yet, so the account may belong to somebody else. Give the role after that.')]);
            }

            self::keepAnAdministrator($user);
            $user->forceFill(['site_role' => $role])->save();
            Audit::log('user.role_changed', $user, data: ['old' => $old->value, 'new' => $role->value]);
        });
    }

    public static function suspend(User $user): void
    {
        DB::transaction(function () use ($user) {
            self::keepAnAdministrator($user);
            $user->forceFill(['suspended_at' => now()])->save();
            DB::table('sessions')->where('user_id', $user->id)->delete();
            Audit::log('user.suspended', $user);
        });
    }

    public static function reinstate(User $user): void
    {
        DB::transaction(function () use ($user) {
            $user->forceFill(['suspended_at' => null])->save();
            Audit::log('user.reinstated', $user);
        });
    }

    /** Removes the person, keeps the work, marks and posts. Cannot be undone. */
    public static function erase(User $user): void
    {
        DB::transaction(function () use ($user) {
            self::keepAnAdministrator($user);

            DB::table('password_reset_tokens')->where('email', $user->email)->delete();
            DB::table('sessions')->where('user_id', $user->id)->delete();
            $user->notifications()->delete();
            $user->enrolments()->whereNull('ended_at')->get()->each(fn (Enrolment $e) => Enrolments::end($e));

            $user->forceFill([
                'name' => "Former user #{$user->id}",
                'email' => "erased-{$user->id}@example.invalid",
                'email_verified_at' => null,
                'password' => Str::random(64),
                'remember_token' => null,
                'site_role' => SiteRole::Member,
                'timezone' => null,
                'email_notifications' => false,
                'suspended_at' => $user->suspended_at ?? now(),
                'erased_at' => now(),
            ])->save();

            Audit::log('user.erased', $user);
        });
    }

    private static function invitationKey(User $user): string
    {
        return hash_hmac('sha256', $user->email.'|'.$user->password, config('app.key'));
    }

    /** The policy already refuses this. The lock covers two administrators acting on each other at once. */
    private static function keepAnAdministrator(User $user): void
    {
        $admins = User::where('site_role', SiteRole::Admin)
            ->whereNull('suspended_at')
            ->whereNull('erased_at')
            ->lockForUpdate()
            ->pluck('id');

        if ($admins->all() === [$user->id]) {
            throw ValidationException::withMessages([
                'account' => __('The site needs at least one active administrator.'),
            ]);
        }
    }
}
