<?php

namespace App\Livewire\Accounts;

use App\Accounts\PasswordLink;
use App\Concerns\PasswordValidationRules;
use App\Livewire\Actions\Logout;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Password;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Title;
use Livewire\Component;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;

/** Where somebody goes when an administrator asked for a new password. Saving it clears the request (see register.php). */
#[Title('Choose a new password')]
class ChangePassword extends Component
{
    use PasswordValidationRules;

    public string $current_password = '';

    public string $password = '';

    public string $password_confirmation = '';

    public function mount(): void
    {
        if (! Auth::user()->must_change_password) {
            $this->redirectRoute('security.edit');
        }
    }

    /** The new password is chosen on the page behind the link, which is for signed-out people. */
    public function sendLink(Logout $logout): void
    {
        abort_unless($this->byLink(), 403);

        $me = Auth::user();

        try {
            PasswordLink::send($me);
        } catch (TransportExceptionInterface $e) {
            report($e);
            Password::deleteToken($me); // or the next try counts as too soon

            throw ValidationException::withMessages(['link' => __('The email could not be sent. Try again in a few minutes. If it fails again, tell the people who run the site.')]);
        }

        $logout();

        session()->flash('status', __('We sent a link to :email. Open it to choose your new password.', ['email' => $me->email]));
        $this->redirectRoute('login');
    }

    public function save(): void
    {
        abort_if($this->byLink(), 403);

        try {
            $input = $this->validate([
                'current_password' => $this->currentPasswordRules(),
                'password' => [...$this->passwordRules(), 'different:current_password'],
            ], ['password.different' => __('Choose a password you have not used here before.')]);
        } finally {
            $this->reset('current_password', 'password', 'password_confirmation');
        }

        Auth::user()->update(['password' => $input['password']]);

        Flux::toast(variant: 'success', text: __('Password changed.'));
        $this->redirectIntended(route('dashboard'));
    }

    public function render(): View
    {
        return view('livewire.accounts.change-password', ['byLink' => $this->byLink()]);
    }

    private function byLink(): bool
    {
        return Auth::user()->must_change_password && PasswordLink::neededBy(Auth::user());
    }
}
