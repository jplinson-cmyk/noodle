<?php

namespace App\Accounts;

use App\Enums\SiteRole;
use App\Models\Cohort;
use App\Models\ProfileField;
use App\Models\User;
use App\People\Accounts;
use App\Settings\EmailDomains;
use App\Support\Csv;
use App\Support\Text;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * Accounts from a CSV file. The first row names the columns: email and name (or firstname and lastname), and if wanted
 * role, timezone, cohort, suspended and profile_field_SHORTNAME. New people can get an invitation; the file never holds passwords.
 */
final class PeopleImport
{
    public const MAX_ROWS = 5000;

    public const TYPES = [
        'add' => 'Add new people only',
        'update' => 'Update existing people only',
        'both' => 'Add new people and update existing ones',
    ];

    public const DELIMITERS = [',' => 'Comma', ';' => 'Semicolon', "\t" => 'Tab'];

    private const COLUMNS = ['email', 'name', 'firstname', 'lastname', 'role', 'timezone', 'cohort', 'suspended'];

    /** @var list<array{line: int, values: array<string, string>}> */
    private array $rows = [];

    /** @var array<string, int> the line where each address is used first */
    private array $firstLine = [];

    /** @var array<string, array<string, int>> for fields where every answer is different: the line where each is used first */
    private array $firstAnswer = [];

    /** @var Collection<int, ProfileField> */
    private Collection $fields;

    /** @throws ValidationException on the key "file" when the file cannot be used at all */
    public function __construct(
        string $path,
        string $delimiter,
        private readonly string $type,
        private readonly User $by,
        private readonly SiteRole $defaultRole,
        private readonly ?Cohort $cohort,
        private readonly bool $invite = true,
    ) {
        $this->fields = CustomFields::all();
        $this->read($path, $delimiter);
    }

    public function count(): int
    {
        return count($this->rows);
    }

    /**
     * What would happen to each row, without changing anything.
     *
     * @return list<array{line: int, email: string, name: string, action: string, problems: list<string>, values: array<string, mixed>, user: ?User}>
     */
    public function check(int $offset = 0, ?int $length = null): array
    {
        $rows = array_slice($this->rows, $offset, $length);
        $people = collect(array_chunk(array_column(array_column($rows, 'values'), 'email'), 500))
            ->flatMap(fn (array $emails) => User::whereIn('email', $emails)->get())
            ->keyBy('email');
        $cohorts = Cohort::get(['id', 'name', 'code']);

        return array_map(fn (array $row) => $this->checkRow($row, $people->get($row['values']['email']), $cohorts), $rows);
    }

    /**
     * Adds or updates the people of these rows. A row with a problem changes nothing.
     *
     * @return list<array{line: int, email: string, name: string, action: string, problems: list<string>}>
     */
    public function run(int $offset, int $length): array
    {
        return array_map(function (array $row): array {
            if ($row['action'] === 'add' || $row['action'] === 'update') {
                try {
                    DB::transaction(fn () => $this->write($row));
                } catch (ValidationException $e) {
                    $row = ['action' => 'error', 'problems' => $e->validator->errors()->all()] + $row;
                } catch (Throwable $e) {
                    // One broken row must not keep the rest from being added.
                    report($e);
                    $row = ['action' => 'error', 'problems' => [__('This row could not be saved.')]] + $row;
                }
            }

            return array_diff_key($row, ['values' => 0, 'user' => 0]);
        }, $this->check($offset, $length));
    }

    /** @param  array<string, mixed>  $row */
    private function write(array $row): void
    {
        $values = $row['values'];
        $person = $row['user'];

        if ($person === null) {
            $role = $values['role'] ?? $this->defaultRole;
            $person = $this->invite
                ? Accounts::invite($values['name'], $values['email'], $role)
                : NewAccount::create($values['name'], $values['email'], $role);
        } else {
            if (isset($values['name'])) {
                Accounts::update($person, $values['name'], $person->email);
            }

            if (isset($values['role'])) {
                Accounts::changeRole($person, $values['role']);
            }
        }

        if (isset($values['timezone'])) {
            $person->forceFill(['timezone' => $values['timezone']])->save();
        }

        CustomFields::save($person, $this->fields, $values['custom']);

        foreach (array_filter([$values['cohort'] ?? null, $this->cohort]) as $cohort) {
            Cohorts::add($cohort, [$person->id]);
        }

        if (isset($values['suspended']) && $values['suspended'] !== ($person->suspended_at !== null)) {
            $values['suspended'] ? Accounts::suspend($person) : Accounts::reinstate($person);
        }
    }

    /**
     * @param  array{line: int, values: array<string, string>}  $row
     * @param  Collection<int, Cohort>  $cohorts
     * @return array<string, mixed>
     */
    private function checkRow(array $row, ?User $person, Collection $cohorts): array
    {
        // An empty cell leaves what is there.
        $given = array_filter($row['values'], fn (string $value) => $value !== '');
        $custom = collect($given)
            ->filter(fn (string $value, string $column) => str_starts_with($column, 'profile_field_'))
            ->mapWithKeys(fn (string $value, string $column) => [Str::after($column, 'profile_field_') => $value])
            ->all();

        $name = $given['name'] ?? trim(($given['firstname'] ?? '').' '.($given['lastname'] ?? ''));
        $result = [
            'line' => $row['line'],
            'email' => $row['values']['email'],
            'name' => $name !== '' ? $name : (string) $person?->name,
            'action' => $person ? 'update' : 'add',
            'problems' => [],
            'values' => ['email' => $row['values']['email'], 'custom' => $custom],
            'user' => $person,
        ];

        if (($person && $this->type === 'add') || (! $person && $this->type === 'update')) {
            return ['action' => 'skip', 'problems' => [$person ? __('Already has an account.') : __('Has no account.')]] + $result;
        }

        $fields = $this->fields->whereIn('shortname', array_keys($custom))->values();
        $validator = Validator::make(['name' => $name, 'custom' => $custom] + $given + ['email' => ''], [
            'email' => ['required', 'email', 'max:255', ...($person ? [] : [new EmailDomains])],
            'name' => [$person ? 'nullable' : 'required', 'string', 'max:255'],
            'role' => [Rule::enum(SiteRole::class)],
            'timezone' => ['timezone:all'],
            'suspended' => ['boolean'],
            ...CustomFields::rules($fields, false, $person),
        ], attributes: CustomFields::labels($fields));
        $problems = $validator->errors()->all();

        if ($this->firstLine[$result['email']] !== $row['line']) {
            $problems[] = __('This address is already used on line :line.', ['line' => $this->firstLine[$result['email']]]);
        }

        foreach ($fields->where('unique_values', true) as $field) {
            $line = $this->firstAnswer[$field->shortname][$custom[$field->shortname]];

            if ($line !== $row['line']) {
                $problems[] = __(':field: this answer is already used on line :line.', ['field' => $field->name, 'line' => $line]);
            }
        }

        if ($name !== '') {
            $result['values']['name'] = $name;
        }

        if (isset($given['timezone'])) {
            $result['values']['timezone'] = $given['timezone'];
        }

        if (isset($given['cohort'])) {
            $result['values']['cohort'] = $cohorts->first(fn (Cohort $cohort) => in_array($given['cohort'], [$cohort->code, $cohort->name], true));

            if ($result['values']['cohort'] === null) {
                $problems[] = __('There is no cohort called ":name".', ['name' => $given['cohort']]);
            }
        }

        if ($problems === []) {
            $problems = $this->refusals($person, SiteRole::tryFrom($given['role'] ?? ''), isset($given['suspended']) ? (bool) $given['suspended'] : null, $result['values']);
        }

        return ($problems === [] ? [] : ['action' => 'error', 'problems' => $problems]) + $result;
    }

    /**
     * What the person importing may not do to this account.
     *
     * @param  array<string, mixed>  $values  gets the role and suspension that are allowed
     * @return list<string>
     */
    private function refusals(?User $person, ?SiteRole $role, ?bool $suspended, array &$values): array
    {
        $gate = Gate::forUser($this->by);
        $changesRole = $role !== null && $role !== $person?->site_role;

        $allowed = match (true) {
            $person === null => $gate->allows('create', [User::class, $role ?? $this->defaultRole])
                && ($suspended !== true || $this->by->isAdmin()),
            $person->erased_at !== null, $gate->denies('update', $person) => false,
            $changesRole && $gate->denies('changeRole', $person) => false,
            $suspended !== null && $suspended !== ($person->suspended_at !== null) && $gate->denies('suspend', $person) => false,
            // The only account a manager can update is their own, and there locked and hidden fields are not theirs to fill in.
            $person->is($this->by) && array_diff_key($values['custom'], CustomFields::editableBy($this->by)->keyBy('shortname')->all()) !== [] => false,
            default => true,
        };

        if (! $allowed) {
            return [__('You may not give or change this role or account.')];
        }

        if ($person?->claimsAddress() && (($changesRole && $role !== SiteRole::Member) || ($values['cohort'] ?? $this->cohort))) {
            return [__('This person has not confirmed their email address yet, so they cannot get a role or a cohort.')];
        }

        if ($person === null ? $role !== null : $changesRole) {
            $values['role'] = $role;
        }

        if ($suspended !== null) {
            $values['suspended'] = $suspended;
        }

        return [];
    }

    private function read(string $path, string $delimiter): void
    {
        $file = fopen('php://temp', 'r+b');
        fwrite($file, Text::ofFile((string) file_get_contents($path)));
        rewind($file);

        $header = array_map(fn (?string $name) => Str::lower(trim((string) $name)), fgetcsv($file, null, $delimiter, '"', '') ?: []);
        $this->checkHeader($header);

        for ($line = 2; ($cells = fgetcsv($file, null, $delimiter, '"', '')) !== false; $line++) {
            // The quote that ExportPeople puts in front of a possible formula goes away again.
            $cells = array_map(fn (?string $cell) => trim(Csv::plain((string) $cell, $delimiter)), $cells);

            if (implode('', $cells) === '') {
                continue;
            }

            if (count($this->rows) === self::MAX_ROWS) {
                $this->fail(__('Use at most :count rows in one file.', ['count' => self::MAX_ROWS]));
            }

            $values = array_combine($header, array_slice(array_pad($cells, count($header), ''), 0, count($header)));
            $values['email'] = Str::lower($values['email']);
            $this->firstLine[$values['email']] ??= $line;

            foreach ($this->fields->where('unique_values', true) as $field) {
                $this->firstAnswer[$field->shortname][$values["profile_field_{$field->shortname}"] ?? ''] ??= $line;
            }

            $this->rows[] = ['line' => $line, 'values' => $values];
        }

        fclose($file);

        if ($this->rows === []) {
            $this->fail(__('The file has no people in it.'));
        }
    }

    /** @param  list<string>  $header */
    private function checkHeader(array $header): void
    {
        $known = [...self::COLUMNS, ...$this->fields->map(fn ($field) => "profile_field_{$field->shortname}")];

        if (! in_array('email', $header, true)) {
            $this->fail(__('The first row must name the columns, and one of them must be "email". Check the separator too.'));
        }

        if ($unknown = array_diff($header, $known)) {
            $this->fail(__('Unknown columns: :names.', ['names' => implode(', ', array_map(fn (string $name) => '"'.Str::limit($name, 40).'"', $unknown))]));
        }

        if (count($header) !== count(array_unique($header))) {
            $this->fail(__('A column appears twice in the first row.'));
        }
    }

    private function fail(string $message): never
    {
        throw ValidationException::withMessages(['file' => $message]);
    }
}
