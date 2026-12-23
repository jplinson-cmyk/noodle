<?php

namespace App\People;

use App\Concerns\PasswordValidationRules;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/** Signed-out page where an invited person chooses a password. */
class InvitationController
{
    use PasswordValidationRules;

    public function show(Request $request, int $user, string $key): Response
    {
        return $this->page($request, $this->invited($request, $user, $key));
    }

    public function store(Request $request, int $user, string $key): Response|RedirectResponse
    {
        $invited = $this->invited($request, $user, $key);

        if (! $invited) {
            return $this->page($request, null);
        }

        $input = $request->validate(['password' => $this->passwordRules()]);

        Accounts::acceptInvitation($invited, $input['password']);

        return to_route('login')->with('status', __('Your password is set. You can sign in now.'));
    }

    private function invited(Request $request, int $user, string $key): ?User
    {
        $invited = $request->hasValidSignature() ? User::find($user) : null;

        return $invited && Accounts::canAcceptInvitation($invited, $key) ? $invited : null;
    }

    private function page(Request $request, ?User $invited): Response
    {
        return response()
            ->view('livewire.admin.invitation', ['invited' => $invited, 'url' => $request->fullUrl()], $invited ? 200 : 403)
            ->header('Referrer-Policy', 'no-referrer');
    }
}
