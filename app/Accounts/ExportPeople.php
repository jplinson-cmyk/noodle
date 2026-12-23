<?php

namespace App\Accounts;

use App\Models\User;
use App\Support\Csv;
use Illuminate\Database\Eloquent\Collection;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** People as a CSV file for a spreadsheet. */
final class ExportPeople
{
    /** @param  Collection<int, User>  $people */
    public function __invoke(Collection $people): StreamedResponse
    {
        $people->loadMissing(['cohorts', 'profileValues.field']);
        $fields = CustomFields::all()->pluck('shortname');

        return response()->streamDownload(function () use ($people, $fields) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.
            $this->line($out, ['email', 'name', 'role', 'timezone', 'suspended', ...$fields->map(fn (string $name) => "profile_field_{$name}"), 'cohorts', 'last access (UTC)']);

            foreach ($people as $person) {
                $values = $person->profileValues->pluck('value', 'field.shortname');
                $this->line($out, [
                    $person->email,
                    $person->name,
                    $person->site_role->value,
                    $person->timezone,
                    $person->suspended_at ? '1' : '0',
                    ...$fields->map(fn (string $name) => $values->get($name)),
                    $person->cohorts->pluck('name')->implode(', '),
                    $person->last_access_at?->format('Y-m-d H:i'),
                ]);
            }

            fclose($out);
        }, 'users.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /**
     * A quote in front stops a spreadsheet from running a name as a formula.
     *
     * @param  resource  $out
     * @param  list<?string>  $cells
     */
    private function line($out, array $cells): void
    {
        fputcsv($out, array_map(
            fn (?string $cell) => Csv::cell((string) $cell),
            $cells,
        ), ',', '"', '');
    }
}
