<?php

namespace App\Livewire\Admin;

use App\Settings\Settings;
use App\Settings\SettingsRegistry;
use App\Settings\SiteImages;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Draws and saves any page of SettingsRegistry. Site administration also puts it in search results, with `only` the fields found. */
class SiteSettings extends Component
{
    use WithFileUploads;

    #[Locked]
    public string $page = 'site';

    /** @var list<string> */
    #[Locked]
    public array $only = [];

    /** @var array<string, mixed> */
    public array $values = [];

    /** @var array<string, mixed> new pictures, not saved yet */
    public array $images = [];

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    /** @param  list<string>  $only */
    public function mount(string $page = 'site', array $only = []): void
    {
        SettingsRegistry::get($page);
        $this->page = $page;
        $this->only = $only;

        foreach ($this->fields() as $key => $field) {
            if ($field['type'] !== 'image') {
                $this->values[$key] = $this->toForm($field, Settings::get($key));
            }
        }

        // The default can be above what this server takes, and that must not block saving the other settings.
        if (isset($this->values['max_upload_mb'])) {
            $this->values['max_upload_mb'] = min($this->values['max_upload_mb'], SettingsRegistry::serverLimitMb());
        }
    }

    /** @return array<string, list<mixed>> */
    protected function rules(): array
    {
        $rules = [];

        foreach ($this->fields() as $key => $field) {
            if ($field['type'] === 'image') {
                $rules["images.{$key}"] = ['nullable', 'file', ...$field['rules']];

                continue;
            }

            $rules["values.{$key}"] = $field['type'] === 'select' ? [...$field['rules'], Rule::in(array_keys(($field['options'])()))] : $field['rules'];

            foreach ($field['each'] as $path => $each) {
                $rules["values.{$key}.{$path}"] = $each;
            }
        }

        return $rules;
    }

    /** @return array<string, string> */
    protected function validationAttributes(): array
    {
        $names = ['values.custom_menu.*.label' => __('text'), 'values.custom_menu.*.url' => __('address')];

        foreach ($this->fields() as $key => $field) {
            $names["values.{$key}"] = $names["values.{$key}.*"] = $names["images.{$key}"] = Str::lower(__($field['label']));
        }

        return $names;
    }

    public function save(): void
    {
        $this->validate();

        DB::transaction(function () {
            foreach ($this->fields() as $key => $field) {
                if ($field['type'] !== 'image') {
                    Settings::change($key, $this->fromForm($field, $this->values[$key] ?? null));
                } elseif (($this->images[$key] ?? null) instanceof UploadedFile) {
                    SiteImages::store($key, $this->images[$key]);
                }
            }
        });

        $this->reset('images');
        Flux::toast(variant: 'success', text: __('Settings saved.'));
    }

    public function removeImage(string $key): void
    {
        abort_unless(($this->fields()[$key]['type'] ?? null) === 'image', 404);

        SiteImages::remove($key);
        unset($this->images[$key]);
        Flux::toast(variant: 'success', text: __('Picture removed.'));
    }

    public function addLink(): void
    {
        if (count($this->values['custom_menu'] ?? []) < 10) {
            $this->values['custom_menu'][] = ['label' => '', 'url' => '', 'new_tab' => false];
        }
    }

    public function removeLink(int $index): void
    {
        unset($this->values['custom_menu'][$index]);
        $this->values['custom_menu'] = array_values($this->values['custom_menu']);
    }

    public function moveLink(int $index, int $by): void
    {
        $links = $this->values['custom_menu'] ?? [];
        $to = $index + ($by < 0 ? -1 : 1);

        if (isset($links[$index], $links[$to])) {
            [$links[$index], $links[$to]] = [$links[$to], $links[$index]];
            $this->values['custom_menu'] = $links;
        }
    }

    public function render(): View
    {
        $page = SettingsRegistry::get($this->page);

        return view('livewire.admin.site-settings', ['about' => $page, 'fields' => $this->fields()])
            ->title(__($page['label']))
            ->layoutData(['wide' => true]);
    }

    /** @return array<string, array<string, mixed>> */
    private function fields(): array
    {
        $fields = SettingsRegistry::get($this->page)['fields'];

        return $this->only === [] ? $fields : array_intersect_key($fields, array_flip($this->only));
    }

    /** @param  array<string, mixed>  $field */
    private function toForm(array $field, mixed $value): mixed
    {
        return match ($field['type']) {
            'bool' => (bool) $value,
            'datetime' => $value === null ? '' : LocalTime::forInput(Date::parse($value)),
            'slots' => array_pad(array_slice((array) $value, 0, 3), 3, ''),
            'menu' => (array) $value,
            default => $value ?? '',
        };
    }

    /** @param  array<string, mixed>  $field */
    private function fromForm(array $field, mixed $value): mixed
    {
        $text = is_scalar($value) ? trim((string) $value) : '';

        return match (true) {
            $field['type'] === 'bool' => (bool) $value,
            $field['type'] === 'slots' => array_values(array_unique(array_filter((array) $value))),
            $field['type'] === 'menu' => array_map(fn (array $link) => [
                'label' => trim((string) $link['label']),
                'url' => trim((string) $link['url']),
                'new_tab' => (bool) ($link['new_tab'] ?? false),
            ], array_values((array) $value)),
            $text === '' => null,
            in_array('integer', $field['rules'], true) => (int) $text,
            $field['type'] === 'datetime' => LocalTime::toUtc($text)->toIso8601String(),
            default => $text,
        };
    }
}
