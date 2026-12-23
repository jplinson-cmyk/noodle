<?php

namespace App\Livewire\Accounts;

use App\Accounts\TwoStep;
use App\Audit\Audit;
use App\Models\User;
use App\Notifications\Profile\SignInChanged;
use App\Settings\Settings;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Fortify\Actions\ConfirmTwoFactorAuthentication;
use Laravel\Fortify\Actions\DisableTwoFactorAuthentication;
use Laravel\Fortify\Actions\EnableTwoFactorAuthentication;
use Laravel\Fortify\Actions\GenerateNewRecoveryCodes;
use Laravel\Fortify\Fortify;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Your own two-step sign-in. The route asks for the password first, and Livewire checks that again on every action. */
#[Title('Two-step sign-in')]
class TwoStepSignIn extends Component
{
    public string $code = '';

    /** The recovery codes are on screen: right after setting up, or when asked for. */
    #[Locked]
    public bool $showCodes = false;

    public function start(EnableTwoFactorAuthentication $enable): void
    {
        abort_if($this->me()->hasEnabledTwoFactorAuthentication(), 403);

        // A new secret each time, so a code scanned in an unfinished try never works.
        $enable($this->me(), true);
        session(['two_step_key' => $this->me()->two_factor_secret]);
    }

    public function confirm(ConfirmTwoFactorAuthentication $confirm): void
    {
        abort_if($this->me()->hasEnabledTwoFactorAuthentication(), 403);
        $this->validate(['code' => ['required', 'string', 'max:20']]);

        $this->code = preg_replace('/\s+/', '', $this->code);
        $confirm($this->me(), $this->code);

        // Whoever got in elsewhere with the password alone has to log in again, with a code.
        DB::table('sessions')->where('user_id', $this->me()->id)->where('id', '!=', session()->getId())->delete();
        $this->me()->forceFill(['remember_token' => Str::random(60)])->save();

        Audit::log('user.two_step_on', $this->me());
        $this->me()->notify(new SignInChanged(__('Two-step sign-in was turned on')));
        $this->reset('code');
        $this->showCodes = true;
        Flux::toast(variant: 'success', text: __('Two-step sign-in is on.'));
    }

    public function cancel(DisableTwoFactorAuthentication $disable): void
    {
        if (! $this->me()->hasEnabledTwoFactorAuthentication()) {
            $disable($this->me());
        }
    }

    public function revealCodes(): void
    {
        abort_unless($this->me()->hasEnabledTwoFactorAuthentication(), 403);

        Audit::log('user.two_step_codes_shown', $this->me());
        $this->showCodes = true;
    }

    public function newCodes(GenerateNewRecoveryCodes $generate): void
    {
        abort_unless($this->me()->hasEnabledTwoFactorAuthentication(), 403);

        $generate($this->me());
        Audit::log('user.two_step_codes_made', $this->me());
        $this->me()->notify(new SignInChanged(__('New recovery codes for two-step sign-in were made')));
        $this->showCodes = true;
        Flux::toast(variant: 'success', text: __('New codes made. The old ones no longer work.'));
    }

    /** Also the way to another phone. Who must use it is sent to set it up again before anything else. */
    public function turnOff(DisableTwoFactorAuthentication $disable): void
    {
        $disable($this->me());
        Audit::log('user.two_step_off', $this->me());
        $this->me()->notify(new SignInChanged(__('Two-step sign-in was turned off')));
        $this->showCodes = false;
        Flux::modals()->close();
        Flux::toast(variant: 'success', text: __('Two-step sign-in is off.'));
    }

    public function render(): View
    {
        $me = $this->me();
        $on = $me->hasEnabledTwoFactorAuthentication();
        // Only here where it was started: a key that somebody else has seen protects nothing.
        $settingUp = ! $on && $me->two_factor_secret !== null && session('two_step_key') === $me->two_factor_secret;

        // The name shown in the authenticator app.
        config(['app.name' => Settings::get('site_name')]);

        return view('livewire.accounts.two-step-sign-in', [
            'on' => $on,
            'required' => TwoStep::requiredFor($me),
            'qrCode' => $settingUp ? $me->twoFactorQrCodeSvg() : null,
            'secret' => $settingUp ? Fortify::currentEncrypter()->decrypt($me->two_factor_secret) : null,
            'codes' => $on && $this->showCodes ? $me->recoveryCodes() : [],
        ]);
    }

    private function me(): User
    {
        return Auth::user();
    }
}
