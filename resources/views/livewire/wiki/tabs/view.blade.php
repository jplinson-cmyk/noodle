<x-card>
    <div class="reading">{{ $html }}</div>
</x-card>
<p class="text-sm text-muted">
    {{ __('Last changed by :name on', ['name' => $page->current->user->name]) }} <x-datetime :value="$page->current->created_at" />
</p>
