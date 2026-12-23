{{-- Needs $rows from App\People\CourseLog::rows(). --}}
<x-table :aria-label="$title">
    <x-slot:head>
        <th scope="col">{{ __('Time') }}</th>
        <th scope="col">{{ __('User full name') }}</th>
        <th scope="col">{{ __('Affected user') }}</th>
        <th scope="col">{{ __('Event context') }}</th>
        <th scope="col">{{ __('Component') }}</th>
        <th scope="col">{{ __('Event name') }}</th>
        <th scope="col">{{ __('Description') }}</th>
        <th scope="col">{{ __('Origin') }}</th>
        <th scope="col">{{ __('IP address') }}</th>
    </x-slot:head>
    @foreach ($rows as $row)
        <tr wire:key="event-{{ $row['id'] }}">
            <td class="whitespace-nowrap">{{ $row['time'] }}</td>
            <td>{{ $row['who'] }}</td>
            <td>{{ $row['affected'] }}</td>
            <td>{{ $row['context'] }}</td>
            <td>{{ $row['component'] }}</td>
            <td>{{ $row['event'] }}</td>
            <td class="wrap-anywhere">{{ $row['description'] }}</td>
            <td>{{ $row['origin'] }}</td>
            <td>{{ $row['ip'] }}</td>
        </tr>
    @endforeach
</x-table>
