<?php

namespace App\Records;

use App\Models\Record;
use App\Models\RecordField;
use App\Models\RecordSet;
use App\Support\LocalTime;
use App\Support\Markdown;
use Illuminate\Support\Collection;
use Illuminate\Support\HtmlString;
use Illuminate\Support\Str;

/** Fills in a teacher's own layout: Markdown where [[Field name]] stands for an answer. */
final class Templates
{
    /** A character no keyboard makes and Markdown leaves alone, around the place of an answer. */
    private const MARK = "\u{E000}";

    /** @param  Collection<int, RecordField>  $fields */
    public static function render(string $template, Collection $fields, Record $record): HtmlString
    {
        $parts = [
            'author' => fn () => e($record->user->name),
            'added' => fn () => e(LocalTime::display($record->created_at)),
            'changed' => fn () => e(LocalTime::display($record->updated_at)),
        ];
        $text = str_replace(self::MARK, '', $template);

        foreach ($parts as $name => $part) {
            $text = str_replace("##{$name}##", self::MARK.$name.self::MARK, $text);
        }

        foreach ($fields as $field) {
            $text = str_ireplace("[[{$field->name}]]", self::MARK.Fields::key($field).self::MARK, $text);
            // Livewire puts marks around each @if, with a line end inside them that would show as a space before a comma.
            $parts[Fields::key($field)] = fn () => trim(preg_replace('/<!--\[if (END)?BLOCK\]><!\[endif\]-->/', '', view('livewire.records.value', ['field' => $field, 'record' => $record])->render()));
        }

        // Answers go in after the Markdown is cleaned, and never inside a tag, where one could add attributes of its own.
        $mark = self::MARK.'(\w+)'.self::MARK;

        return new HtmlString(preg_replace_callback("/<[^>]*>|{$mark}/u", fn (array $found) => isset($found[1])
            ? ($parts[$found[1]] ?? fn () => '')()
            : preg_replace("/{$mark}/u", '', $found[0]), (string) Markdown::render($text)));
    }

    /** Keeps the layouts working when a field gets another name. */
    public static function rename(RecordSet $set, string $from, string $to): void
    {
        foreach (['list_template', 'single_template'] as $template) {
            $set->{$template} = $set->{$template} === null ? null : str_ireplace("[[{$from}]]", "[[{$to}]]", $set->{$template});
        }

        $set->save();
    }

    /**
     * A layout to start from: every field with its name.
     *
     * @param  Collection<int, RecordField>  $fields
     */
    public static function example(Collection $fields): string
    {
        return $fields->map(fn (RecordField $field) => '**'.Str::of($field->name)->replaceMatches('/([\\\\*_`<>])/', '\\\\$1')."**  \n[[{$field->name}]]")->implode("\n\n");
    }
}
