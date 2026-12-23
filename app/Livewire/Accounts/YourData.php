<?php

namespace App\Livewire\Accounts;

use App\Accounts\DataRequests;
use App\Models\DataRequest;
use App\Settings\Settings;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Ask for a copy of your own data, or for your account to be erased, and see what came of it. */
#[Title('Your data')]
class YourData extends Component
{
    public string $type = 'export';

    public string $note = '';

    public function send(): void
    {
        $input = $this->validate([
            'type' => ['required', Rule::in(array_keys(DataRequest::TYPES))],
            'note' => ['nullable', 'string', 'max:1000'],
        ]);

        DataRequests::open(Auth::user(), $input['type'], Auth::user(), trim((string) $input['note']) ?: null);

        $this->reset();
        Flux::toast(variant: 'success', text: __('Request sent.'));
    }

    public function render(): View
    {
        return view('livewire.accounts.your-data', [
            'requests' => DataRequest::where('user_id', Auth::id())->latest('id')->get(),
            'contact' => Settings::get('privacy_contact_email') ?? Settings::get('support_email'),
        ]);
    }
}
