<?php

namespace App\Livewire\Admin\People;

use App\Accounts\PeopleImport;
use App\Audit\Audit;
use App\Enums\SiteRole;
use App\Http\Middleware\EndIdleSession;
use App\Models\Cohort;
use App\Models\ProfileField;
use App\Models\User;
use App\Settings\Settings;
use App\Support\Csv;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/** Three steps: choose a file, look at what would happen, then add people a few at a time while the page shows how far it is. */
#[Title('Upload users')]
class UploadUsers extends Component
{
    use WithFileUploads;

    private const PREVIEW = 10;

    /** Making an account hashes a password on purpose slowly, so this many fit in one request. */
    private const BATCH = 10;

    /** The page shows this many problems. The download has all of them. */
    private const SHOWN = 100;

    /** @var TemporaryUploadedFile|null */
    public $file = null;

    public string $delimiter = ',';

    public string $type = 'add';

    public string $role = 'member';

    public string $cohort = '';

    public bool $invite = true;

    /** What was chosen when the file was checked. The browser can still change the form behind it, so that no longer counts. */
    #[Locked]
    public array $choices = [];

    /** The upload ended before the last row. */
    #[Locked]
    public bool $stopped = false;

    /** choose, preview, running or done */
    #[Locked]
    public string $step = 'choose';

    #[Locked]
    public int $position = 0;

    #[Locked]
    public int $total = 0;

    /** @var array<string, int> */
    #[Locked]
    public array $counts = ['add' => 0, 'update' => 0, 'skip' => 0, 'error' => 0];

    /** @var list<array{line: int, email: string, problems: list<string>}> the first rows that changed nothing */
    #[Locked]
    public array $refused = [];

    /** @var list<array<string, mixed>> */
    #[Locked]
    public array $rows = [];

    public function boot(): void
    {
        Gate::authorize('create', [User::class, SiteRole::Member]);
    }

    public function preview(): void
    {
        abort_unless($this->step === 'choose', 403);
        $this->choices = $this->choose();
        $import = $this->import();

        $this->clear();
        $this->total = $import->count();
        $checked = $import->check();

        $this->record($checked);

        $this->rows = array_map(fn (array $row) => array_diff_key($row, ['values' => 0, 'user' => 0]), array_slice($checked, 0, self::PREVIEW));
        $this->step = 'preview';
    }

    public function back(): void
    {
        abort_unless($this->step === 'preview', 403);
        $this->step = 'choose';
    }

    public function start(): void
    {
        abort_unless($this->step === 'preview', 403);

        $this->clear();
        $this->position = 0;
        $this->step = 'running';
    }

    /** The page calls this again and again until every row is done. */
    public function importNext(): void
    {
        if ($this->step !== 'running') {
            return;
        }

        EndIdleSession::active(); // or a long file would stop halfway when nobody clicks

        try {
            $this->record($this->import()->run($this->position, self::BATCH));
            $this->position = min($this->total, $this->position + self::BATCH);
        } catch (Throwable $e) {
            // The file or the cohort is gone. Stop, or the page would ask for the same rows for ever.
            report($e);
            $this->stopped = true;
        }

        if ($this->stopped || $this->position === $this->total) {
            $this->step = 'done';
            TemporaryUploadedFile::createFromLivewire($this->choices['file'])->delete();
            $this->file = null;
            Audit::log('users.uploaded', data: $this->counts + ['stopped' => $this->stopped]);
        }
    }

    public function again(): void
    {
        $this->clear();
        $this->reset();
    }

    public function downloadProblems(): StreamedResponse
    {
        $rows = Cache::get($this->problemsKey(), $this->refused);

        return response()->streamDownload(function () use ($rows) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF");
            fputcsv($out, ['line', 'email', 'problem'], ',', '"', '');

            foreach ($rows as $row) {
                // A quote in front stops a spreadsheet from running an address as a formula.
                fputcsv($out, array_map(
                    fn (string $cell) => Csv::cell($cell),
                    [(string) $row['line'], $row['email'], implode(' ', $row['problems'])],
                ), ',', '"', '');
            }

            fclose($out);
        }, 'upload-problems.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    public function render(): View
    {
        return view('livewire.admin.people.upload-users', [
            'types' => Auth::user()->isAdmin() ? PeopleImport::TYPES : ['add' => PeopleImport::TYPES['add']],
            'roles' => $this->roles(),
            'cohorts' => Cohort::orderBy('name')->get(['id', 'name']),
            'fields' => ProfileField::orderBy('position')->pluck('shortname'),
        ]);
    }

    /** @return array<string, mixed> */
    private function choose(): array
    {
        $input = $this->validate([
            'file' => ['required', 'file', 'extensions:csv,txt', 'max:'.(1024 * (int) Settings::get('max_upload_mb'))],
            'delimiter' => ['required', Rule::in(array_keys(PeopleImport::DELIMITERS))],
            'type' => ['required', Rule::in(array_keys(PeopleImport::TYPES))],
            'role' => ['required', Rule::in(array_map(fn (SiteRole $role) => $role->value, $this->roles()))],
            'cohort' => ['nullable', 'integer', Rule::exists(Cohort::class, 'id')],
            'invite' => ['boolean'],
        ]);

        return ['file' => $this->file->getFilename()] + $input;
    }

    private function import(): PeopleImport
    {
        return new PeopleImport(
            TemporaryUploadedFile::createFromLivewire($this->choices['file'])->getRealPath(),
            $this->choices['delimiter'],
            $this->choices['type'],
            Auth::user(),
            SiteRole::from($this->choices['role']),
            $this->choices['cohort'] ? Cohort::findOrFail($this->choices['cohort']) : null,
            $this->choices['invite'],
        );
    }

    /** @return list<SiteRole> */
    private function roles(): array
    {
        return array_values(array_filter(SiteRole::cases(), fn (SiteRole $role) => Gate::allows('create', [User::class, $role])));
    }

    /** @param  list<array<string, mixed>>  $rows */
    private function record(array $rows): void
    {
        $problems = [];

        foreach ($rows as $row) {
            $this->counts[$row['action']]++;

            if ($row['problems'] !== []) {
                $problems[] = ['line' => $row['line'], 'email' => $row['email'], 'problems' => $row['problems']];
            }
        }

        if ($problems !== []) {
            $this->refused = array_slice([...$this->refused, ...$problems], 0, self::SHOWN);
            // Kept on the server: the page is sent again with every batch, and this list can have thousands of rows.
            Cache::put($this->problemsKey(), [...Cache::get($this->problemsKey(), []), ...$problems], now()->addDay());
        }
    }

    private function clear(): void
    {
        $this->counts = array_fill_keys(array_keys($this->counts), 0);
        $this->refused = [];
        Cache::forget($this->problemsKey());
    }

    private function problemsKey(): string
    {
        return 'upload-problems:'.Auth::id().':'.$this->getId();
    }
}
