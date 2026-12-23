<?php

namespace App\Actions\Fortify;

use App\Accounts\CustomFields;
use App\Audit\Audit;
use App\Concerns\PasswordValidationRules;
use App\Concerns\ProfileValidationRules;
use App\Models\User;
use App\Settings\EmailDomains;
use App\Settings\Settings;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use Laravel\Fortify\Contracts\CreatesNewUsers;

class CreateNewUser implements CreatesNewUsers
{
    use PasswordValidationRules, ProfileValidationRules;

    /** shortcut: one number for every site, enough for two classes on one network. Make it a setting when larger groups sign up together. */
    private const PER_HOUR = 60;

    /**
     * Create an account for a visitor. Closed registration answers 404, as the screen does.
     *
     * @param  array<string, mixed>  $input
     */
    public function create(array $input): User
    {
        abort_unless(Settings::get('registration_open'), 404);

        // The form says when an address has an account, so nobody may try a whole list of them.
        $this->limit('register-try', 5 * self::PER_HOUR);

        $rules = $this->profileRules();
        $fields = CustomFields::signup();

        $validated = Validator::make($input, [
            ...$rules,
            'email' => [...$rules['email'], new EmailDomains],
            'password' => $this->passwordRules(),
            // A required answer that is left out is asked for right after signing in (see EnsureAccountReady).
            ...CustomFields::rules($fields, false),
        ], attributes: CustomFields::labels($fields))->validate();

        // Each account sends an email to an address that nobody has checked.
        $this->limit('register', self::PER_HOUR);

        return DB::transaction(function () use ($validated, $fields) {
            $user = User::create(Arr::except($validated, 'custom'));
            CustomFields::save($user, $fields, $validated['custom'] ?? []);
            Audit::log('user.created', $user);

            return $user;
        });
    }

    private function limit(string $what, int $perHour): void
    {
        if (RateLimiter::hit($what.':'.request()->ip(), 3600) > $perHour) {
            throw ValidationException::withMessages(['email' => __('Too many new accounts were made from your network. Try again in an hour.')]);
        }
    }
}
