<?php

namespace Addons\Tiles\Models;

use App\Models\Section;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;

/** The icon and the colour a teacher chose for a section. */
#[Unguarded]
class Tile extends Model
{
    /** Names of Flux icons, with a word a teacher knows. The first one is the standard icon. */
    public const array ICONS = [
        'book-open' => 'Book', 'academic-cap' => 'Study', 'light-bulb' => 'Ideas', 'pencil-square' => 'Writing',
        'document-text' => 'Text', 'clipboard-document-list' => 'Tasks', 'question-mark-circle' => 'Questions', 'chat-bubble-left-right' => 'Talk',
        'user-group' => 'Group', 'calendar-days' => 'Dates', 'calculator' => 'Numbers', 'chart-bar' => 'Charts',
        'beaker' => 'Science', 'globe-alt' => 'World', 'map' => 'Map', 'language' => 'Languages',
        'scale' => 'Law', 'heart' => 'Health', 'paint-brush' => 'Art', 'musical-note' => 'Music',
        'film' => 'Film', 'computer-desktop' => 'Computer', 'wrench-screwdriver' => 'Tools', 'trophy' => 'Finish',
    ];

    /** The six colours of activity kinds, text-kind-resource and so on, so that dark mode and themes follow. The first one is the standard colour. */
    public const array COLOURS = [
        'resource' => 'Teal', 'collaboration' => 'Purple', 'assessment' => 'Pink', 'communication' => 'Orange', 'interactive' => 'Brown', 'other' => 'Grey',
    ];

    protected $table = 'tiles_sections';

    public $timestamps = false;

    /**
     * One for every section, also where nobody chose anything.
     *
     * @param  Collection<int, Section>  $sections
     * @return array<int, self> by section id
     */
    public static function of(Collection $sections): array
    {
        $chosen = self::whereIn('section_id', $sections->modelKeys())->get()->keyBy('section_id');

        return $sections->mapWithKeys(fn (Section $section) => [$section->id => $chosen[$section->id] ?? new self])->all();
    }

    /** @return Attribute<string, string> never a name that is not on the list, which a changed backup file could bring */
    protected function icon(): Attribute
    {
        return Attribute::get(fn (?string $icon) => isset(self::ICONS[$icon ?? '']) ? $icon : array_key_first(self::ICONS));
    }

    /** @return Attribute<string, string> */
    protected function colour(): Attribute
    {
        return Attribute::get(fn (?string $colour) => isset(self::COLOURS[$colour ?? '']) ? $colour : array_key_first(self::COLOURS));
    }
}
