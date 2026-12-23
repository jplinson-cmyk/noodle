<?php

namespace App\Livewire\Feedback;

use App\Feedback\Questions;
use App\Models\Activity;
use App\Models\FeedbackAnswer;
use App\Models\FeedbackItem;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

class EditQuestions extends Component
{
    #[Locked]
    public Activity $activity;

    /** The type of the open form. Null = no form open. */
    #[Locked]
    public ?string $type = null;

    #[Locked]
    public ?int $itemId = null;

    public string $prompt = '';

    public string $label = '';

    public bool $required = false;

    public string $style = 'radio';

    public bool $horizontal = false;

    /** @var list<array{id: string, text: string, value: string}> */
    public array $choices = [];

    public string $min = '';

    public string $max = '';

    public string $maxLength = '255';

    public string $shows = 'course';

    /** The result of the last action, read out by screen readers. */
    #[Locked]
    public string $status = '';

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        abort_unless($this->activity->type === 'feedback', 404);
        Gate::authorize('view', $this->activity);
        Gate::authorize('update', $this->activity);
    }

    public function add(string $type): void
    {
        abort_unless(array_key_exists($type, Questions::types()), 404);
        $this->clear();

        if ($type === 'page_break') {
            $last = $this->activity->feedback->items()->reorder()->orderByDesc('position')->orderByDesc('id')->value('type');

            if ($last === null || $last === 'page_break') {
                $this->status = __('Add a question before the page break.');

                return;
            }

            Questions::add($this->activity, ['type' => $type]);
            $this->status = __('Page break added.');

            return;
        }

        $this->type = $type;
        $this->choices = $this->hasChoices() ? [$this->newChoice(1), $this->newChoice(2), $this->newChoice(3)] : [];
    }

    public function edit(int $id): void
    {
        $item = $this->item($id);
        abort_if($item->type === 'page_break', 404);

        $this->clear();
        $options = $item->options ?? [];
        $this->itemId = $item->id;
        $this->type = $item->type;
        $this->prompt = $item->prompt;
        $this->label = $item->label ?? '';
        $this->required = $item->is_required;
        $this->style = $options['style'] ?? 'radio';
        $this->horizontal = $options['horizontal'] ?? false;
        $this->choices = array_map(fn (array $choice) => [...$choice, 'value' => (string) ($choice['value'] ?? '')], $options['choices'] ?? []);
        $this->min = (string) ($options['min'] ?? '');
        $this->max = (string) ($options['max'] ?? '');
        $this->maxLength = (string) ($options['max_length'] ?? 255);
        $this->shows = $options['shows'] ?? 'course';
    }

    public function addChoice(): void
    {
        if ($this->hasChoices() && count($this->choices) < 30) {
            $this->choices[] = $this->newChoice(count($this->choices) + 1);
        }
    }

    public function removeChoice(string $id): void
    {
        if ($this->itemId && FeedbackAnswer::where('feedback_item_id', $this->item($this->itemId)->id)->get()->pluck('value')->flatten()->contains($id)) {
            $this->addError('choices', __('People have picked this option, so it has to stay.'));

            return;
        }

        $this->choices = array_values(array_filter($this->choices, fn (array $choice) => $choice['id'] !== $id));
        $this->resetValidation();
    }

    public function save(): void
    {
        abort_if($this->type === null, 404);
        $this->validate();

        $values = [
            'type' => $this->type,
            'prompt' => trim($this->prompt),
            'label' => trim($this->label) ?: null,
            'is_required' => $this->required && in_array($this->type, Questions::ASKED, true),
            'options' => $this->options(),
        ];

        $this->itemId ? $this->item($this->itemId)->update($values) : Questions::add($this->activity, $values);

        $this->close();
        $this->status = __('Saved.');
    }

    public function close(): void
    {
        $this->js("document.getElementById('".($this->itemId ? "edit-{$this->itemId}" : 'add-question')."')?.focus()");
        $this->clear();
    }

    public function delete(int $id): void
    {
        $this->item($id)->delete();
        $this->clear();
        $this->status = __('Deleted.');
        $this->js("document.getElementById('add-question')?.focus()");
    }

    public function move(int $id, int $by): void
    {
        $ids = $this->activity->feedback->items()->pluck('id')->all();
        $from = array_search($id, $ids, true);
        abort_if($from === false, 404);

        $to = max(0, min(count($ids) - 1, $from + ($by <=> 0)));
        array_splice($ids, $from, 1);
        array_splice($ids, $to, 0, [$id]);
        Questions::reorder($ids);

        $this->status = __('Moved to place :to of :all.', ['to' => $to + 1, 'all' => count($ids)]);
        $this->js("document.getElementById('".($by < 0 ? 'up' : 'down')."-{$id}')?.focus()");
    }

    public function render(): View
    {
        $items = $this->activity->feedback->items()->get();

        return view('livewire.feedback.edit-questions', [
            'items' => $items,
            'numbers' => $this->activity->feedback->numbers_questions ? Questions::numbers($items) : [],
            'types' => Questions::types(),
            'answered' => $this->activity->feedback->responses()->exists(),
        ])->title(__('Questions'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return array<string, mixed> */
    protected function rules(): array
    {
        return [
            'prompt' => [$this->type === 'information' ? 'nullable' : 'required', 'string', 'max:10000'],
            'label' => ['nullable', 'string', 'max:50'],
            'required' => ['boolean'],
        ] + match ($this->type) {
            'choice', 'rated' => [
                'style' => ['required', Rule::in($this->type === 'choice' ? ['radio', 'checkbox', 'dropdown'] : ['radio', 'dropdown'])],
                'horizontal' => ['boolean'],
                'choices' => ['required', 'array', 'min:2', 'max:30'],
                'choices.*' => ['array:id,text,value'],
                'choices.*.id' => ['required', 'string', 'alpha_num:ascii', 'max:20', 'distinct:strict'],
                'choices.*.text' => ['required', 'string', 'max:500', 'distinct:strict'],
                'choices.*.value' => $this->type === 'rated' ? ['required', 'numeric', 'between:-1000,1000'] : ['nullable'],
            ],
            'numeric' => [
                'min' => ['nullable', 'numeric', 'between:-1000000000000,1000000000000'],
                'max' => ['nullable', 'numeric', 'between:-1000000000000,1000000000000', ...is_numeric($this->min) ? ['gte:min'] : []],
            ],
            'short_text' => ['maxLength' => ['required', 'integer', 'between:1,255']],
            'information' => ['shows' => ['required', Rule::in(['date', 'course', 'category'])]],
            default => [],
        };
    }

    /** @return array<string, string> */
    protected function messages(): array
    {
        return [
            'prompt.required' => $this->type === 'label' ? __('Write the text.') : __('Write the question.'),
            'choices.min' => __('Add at least two options.'),
            'choices.*.text.required' => __('Write this option or remove it.'),
            'choices.*.text.distinct' => __('Two options have the same text.'),
            'choices.*.value.required' => __('Give this option a number.'),
            'choices.*.value.numeric' => __('Give this option a number.'),
            'max.gte' => __('The highest number cannot be below the lowest.'),
        ];
    }

    /** @return array<string, mixed>|null */
    private function options(): ?array
    {
        return match ($this->type) {
            'choice', 'rated' => [
                'style' => $this->style,
                'horizontal' => $this->horizontal,
                'choices' => array_map(fn (array $choice) => [
                    'id' => $choice['id'],
                    'text' => trim($choice['text']),
                    ...$this->type === 'rated' ? ['value' => (float) $choice['value']] : [],
                ], array_values($this->choices)),
            ],
            'numeric' => array_filter(['min' => $this->min, 'max' => $this->max], is_numeric(...)),
            'short_text' => ['max_length' => (int) $this->maxLength],
            'information' => ['shows' => $this->shows],
            default => null,
        };
    }

    private function clear(): void
    {
        $this->reset('type', 'itemId', 'prompt', 'label', 'required', 'style', 'horizontal', 'choices', 'min', 'max', 'maxLength', 'shows', 'status');
        $this->resetValidation();
    }

    private function hasChoices(): bool
    {
        return in_array($this->type, ['choice', 'rated'], true);
    }

    /** @return array{id: string, text: string, value: string} */
    private function newChoice(int $value): array
    {
        return ['id' => Str::lower(Str::random(10)), 'text' => '', 'value' => (string) $value];
    }

    private function item(int $id): FeedbackItem
    {
        return $this->activity->feedback->items()->findOrFail($id);
    }
}
