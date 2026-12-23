<?php

namespace App\Livewire\Accounts;

use App\Accounts\CustomFields;
use App\Models\ProfileField;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Title;
use Livewire\Component;

/** A person's own answers to the extra profile fields of this site. */
#[Title('More about you')]
class MoreDetails extends Component
{
    /** @var array<string, mixed> shortname => answer */
    public array $custom = [];

    public function mount(): void
    {
        $this->custom = CustomFields::forForm(Auth::user(), CustomFields::own());
    }

    public function save(): void
    {
        $fields = $this->editable();
        abort_if($fields->isEmpty(), 403);
        $missing = CustomFields::missingFor(Auth::user());

        $input = $this->validate(CustomFields::rules($fields, true, Auth::user()), attributes: CustomFields::labels($fields));
        CustomFields::save(Auth::user(), $fields, $input['custom'] ?? []);

        Flux::toast(variant: 'success', text: __('Saved.'));

        // They were sent here before they could go on.
        if ($missing) {
            $this->redirectIntended(route('dashboard'));
        }
    }

    public function render(): View
    {
        $fields = CustomFields::own();

        return view('livewire.accounts.more-details', [
            'fields' => $fields,
            'editable' => $fields->contains('locked', false),
        ]);
    }

    /** @return Collection<int, ProfileField> read again on every save, so a locked field is never written */
    private function editable(): Collection
    {
        return CustomFields::own()->where('locked', false)->values();
    }
}
