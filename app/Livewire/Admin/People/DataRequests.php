<?php

namespace App\Livewire\Admin\People;

use App\Accounts\DataRequests as Requests;
use App\Models\DataRequest;
use App\Models\User;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Data requests')]
class DataRequests extends Component
{
    use WithPagination;

    #[Url(except: '')]
    public string $status = '';

    public string $email = '';

    public string $type = 'export';

    public string $note = '';

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function updatedStatus(): void
    {
        $this->resetPage();
    }

    public function approve(int $id): void
    {
        $request = DataRequest::findOrFail($id);

        if ($request->type === 'erase') {
            Gate::authorize('erase', $request->user);
        }

        Requests::approve($request, Auth::user());
        Flux::toast(variant: 'success', text: $request->type === 'erase'
            ? __('Account erased.')
            : __('Approved. The person gets an email when the copy is ready.'));
    }

    public function reject(int $id): void
    {
        Requests::reject(DataRequest::findOrFail($id), Auth::user());
        Flux::toast(variant: 'success', text: __('Request rejected.'));
    }

    /** For somebody who asked by letter or phone. */
    public function add(): void
    {
        $this->email = Str::lower(trim($this->email));
        $input = $this->validate([
            'email' => ['required', 'email'],
            'type' => ['required', Rule::in(array_keys(DataRequest::TYPES))],
            'note' => ['nullable', 'string', 'max:1000'],
        ]);
        $person = User::where('email', $input['email'])->whereNull('erased_at')->first();

        if ($person === null) {
            throw ValidationException::withMessages(['email' => __('Nobody on this site uses this address.')]);
        }

        Requests::open($person, $input['type'], Auth::user(), trim((string) $input['note']) ?: null);

        $this->reset('email', 'type', 'note');
        Flux::modal('new-request')->close();
        Flux::toast(variant: 'success', text: __('Request added.'));
    }

    public function render(): View
    {
        return view('livewire.admin.people.data-requests', [
            'requests' => DataRequest::with(['user', 'requester', 'handler'])
                ->when($this->status !== '', fn ($q) => $q->where('status', $this->status))
                ->latest('id')
                ->paginate(30),
        ])->layoutData(['wide' => true]);
    }
}
