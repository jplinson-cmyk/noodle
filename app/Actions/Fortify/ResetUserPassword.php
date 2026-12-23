<?php

namespace App\Actions\Fortify;

use App\Concerns\PasswordValidationRules;
use App\Models\User;
use Closure;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;
use Laravel\Fortify\Contracts\ResetsUserPasswords;

class ResetUserPassword implements ResetsUserPasswords
{
    use PasswordValidationRules;

    /**
     * Validate and reset the user's forgotten password.
     *
     * @param  array<string, string>  $input
     */
    public function reset(User $user, array $input): void
    {
        Validator::make($input, [
            'password' => [...$this->passwordRules(), function (string $attribute, mixed $value, Closure $fail) use ($user) {
                // An administrator asked for a new one, as on the ChangePassword page.
                if ($user->must_change_password && is_string($value) && Hash::check($value, $user->password)) {
                    $fail(__('Choose a password you have not used here before.'));
                }
            }],
        ])->validate();

        $user->forceFill([
            'password' => $input['password'],
        ])->save();
    }
}
