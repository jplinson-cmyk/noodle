<?php

namespace App\Livewire\Home;

use App\Personal\DashboardLayout;
use App\Support\EditMode;
use Flux\Flux;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\On;

/** Edit controls for one region of the signed-in person's own dashboard. A block is always looked up through that person. */
trait ManagesBlocks
{
    /** The block open in the text form or in the delete question. */
    #[Locked]
    public string $editing = '';

    public string $textTitle = '';

    public ?string $textBody = '';

    /** The two regions are separate components, so each redraws when the other changes. */
    #[On('dashboard-changed')]
    public function redraw(): void {}

    public function addBlock(string $type): void
    {
        DashboardLayout::add(Auth::user(), $type);
        Flux::modal('add-block')->close();
        $this->dispatch('dashboard-changed');
    }

    public function stepBlock(string $key, int $step): void
    {
        DashboardLayout::step(Auth::user(), $key, $step);
        $this->dispatch('dashboard-changed');
    }

    /** Called after a drag, with the new position inside the region. */
    public function dropBlock(string $key, int $position): void
    {
        DashboardLayout::place(Auth::user(), $key, $position);
    }

    public function switchBlock(string $key): void
    {
        DashboardLayout::switchRegion(Auth::user(), $key);
        $this->dispatch('dashboard-changed');
    }

    public function askRemove(string $key): void
    {
        $this->editing = DashboardLayout::find(Auth::user(), $key)->key();
        Flux::modal('remove-block-'.$this->region())->show();
    }

    public function removeBlock(string $key): void
    {
        DashboardLayout::remove(Auth::user(), $key);
        Flux::modal('remove-block-'.$this->region())->close();
        $this->dispatch('dashboard-changed');
    }

    public function editText(string $key): void
    {
        $block = DashboardLayout::find(Auth::user(), $key);

        $this->resetValidation();
        $this->editing = $key;
        $this->textTitle = $block->config['title'] ?? '';
        $this->textBody = $block->config['body'] ?? '';

        Flux::modal('text-block-'.$this->region())->show();
    }

    public function saveText(): void
    {
        $valid = $this->validate([
            'textTitle' => ['nullable', 'string', 'max:100'],
            'textBody' => ['nullable', 'string', 'max:10000'],
        ], attributes: ['textTitle' => __('title'), 'textBody' => __('content')]);

        DashboardLayout::configure(Auth::user(), $this->editing, ['title' => (string) $valid['textTitle'], 'body' => (string) $valid['textBody']]);
        Flux::modal('text-block-'.$this->region())->close();
    }

    abstract protected function region(): string;

    /** @return array<string, mixed> */
    protected function regionData(): array
    {
        $user = Auth::user();

        return [
            'region' => $this->region(),
            'blocks' => DashboardLayout::blocks($user, $this->region()),
            'types' => DashboardLayout::types(),
            'editMode' => EditMode::on($user),
        ];
    }
}
