<div class="space-y-6">
    @include('livewire.activities.header', ['heading' => __('Import and export')])

    <x-card class="space-y-4">
        <h3 class="text-xl/6 font-bold">{{ __('Export') }}</h3>
        <p>{{ __('All approved entries with their keywords and categories. Files, comments and authors are not in it.') }}</p>
        <flux:button icon="arrow-down-tray" :href="route('glossary.export', $activity)">{{ __('Export to CSV') }}</flux:button>
    </x-card>

    <form wire:submit="importRows">
        <x-card class="space-y-4">
            <h3 class="text-xl/6 font-bold">{{ __('Import') }}</h3>
            <p>{{ __('Use a CSV file with these column names in the first row: :columns. Only the first two are needed. Put | between several keywords or categories, and yes or no in the last three.', ['columns' => implode(', ', App\Glossary\Spreadsheet::COLUMNS)]) }}</p>
            <p>{{ __('Each row becomes an entry in your name, approved at once. New categories are made. If a row has a mistake, nothing is imported.') }}</p>
            <x-file-input wire:model="csv" accept=".csv,text/csv" :label="__('CSV file')" :description="__('Up to 2 MB and :number rows.', ['number' => App\Grades\ImportGrades::MOST_ROWS])" />
            @if (count($errors->get('csv')) > 1)
                <ul role="alert" class="list-disc ps-6 text-danger">
                    @foreach (array_slice($errors->get('csv'), 1) as $problem)
                        <li>{{ $problem }}</li>
                    @endforeach
                </ul>
            @endif
            <flux:button type="submit" variant="primary">{{ __('Import') }}</flux:button>
        </x-card>
    </form>
</div>
