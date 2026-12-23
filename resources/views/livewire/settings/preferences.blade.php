<div>
    <x-page-header :$title />
    <div class="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
        @foreach ($groups as $heading => $items)
            <x-block :title="$heading">
                <ul class="flex flex-col gap-2">
                    @foreach ($items as $item)
                        <li><a href="{{ $item['url'] }}" wire:navigate class="text-accent-content hover:underline">{{ $item['label'] }}</a></li>
                    @endforeach
                </ul>
            </x-block>
        @endforeach
    </div>
</div>
