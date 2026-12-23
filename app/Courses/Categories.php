<?php

namespace App\Courses;

use App\Audit\Audit;
use App\Models\Category;
use App\Models\Course;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** Reads the category tree, and the only writer of categories. Callers authorise before they change anything. */
class Categories
{
    /**
     * Categories in display order, keyed by id, each named by its full path: "Science / Biology".
     * Only people who run the site see the hidden ones.
     *
     * @return array<int, string>
     */
    public static function options(): array
    {
        return self::paths(null, (bool) Auth::user()?->managesSite());
    }

    /**
     * A category and everything below it.
     *
     * @return list<int>
     */
    public static function within(int $id): array
    {
        return [$id, ...array_keys(self::paths($id, true))];
    }

    /**
     * Every category in display order, each with its depth, whether it is hidden by itself or by one around it, and
     * the number of courses right inside it.
     *
     * @param  ?callable(mixed): mixed  $courses  counts only these
     * @return Collection<int, array{category: Category, depth: int, hidden: bool, first: bool, last: bool}>
     */
    public static function tree(?callable $courses = null): Collection
    {
        $byParent = Category::withCount(['courses' => $courses ?? fn () => null])->orderBy('position')->orderBy('name')->orderBy('id')->get()
            ->groupBy(fn (Category $c) => $c->parent_id ?? 0);

        $walk = function (int $parent, int $depth, bool $hidden) use (&$walk, $byParent): Collection {
            $siblings = $byParent->get($parent, collect())->values();

            return $siblings->flatMap(fn (Category $c, int $i) => collect([[
                'category' => $c,
                'depth' => $depth,
                'hidden' => $hidden || ! $c->visible,
                'first' => $i === 0,
                'last' => $i === $siblings->count() - 1,
            ]])->concat($walk($c->id, $depth + 1, $hidden || ! $c->visible)));
        };

        return $walk(0, 0, false)->values();
    }

    /**
     * Adds a category, or changes one.
     *
     * @param  array{parent_id: ?int, name: string, idnumber: ?string, description: ?string}  $values
     */
    public static function save(Category $category, array $values): Category
    {
        return DB::transaction(function () use ($category, $values) {
            $new = ! $category->exists;
            $parents = Category::lockForUpdate()->pluck('parent_id', 'id');

            // Climb from the new parent to the top. Meeting the category itself means a loop.
            for ($id = $values['parent_id']; $id !== null; $id = $parents->get($id)) {
                if (! $new && (int) $id === $category->id) {
                    throw ValidationException::withMessages(['parent' => __('A category cannot sit inside itself.')]);
                }
            }

            $moved = $new || $category->parent_id !== $values['parent_id'];

            if ($moved) {
                $last = Category::where('parent_id', $values['parent_id'])->orderByDesc('position')->first();
                $category->position = $last ? $last->position + 1 : 0;
            }

            $category->forceFill($values)->save();
            Audit::log($new ? 'category.created' : 'category.updated', $category, data: ['name' => $category->name]);

            if ($moved && ! $new) {
                self::updateCourses($category);
            }

            return $category;
        });
    }

    /** @param  -1|1  $step */
    public static function move(Category $category, int $step): void
    {
        DB::transaction(function () use ($category, $step) {
            $order = Category::where('parent_id', $category->parent_id)->orderBy('position')->orderBy('name')->orderBy('id')->get()->all();
            $from = array_search($category->id, array_column($order, 'id'));
            $to = $from + $step;

            if (isset($order[$to])) {
                [$order[$from], $order[$to]] = [$order[$to], $order[$from]];
                self::number($order);
            }
        });
    }

    /**
     * Orders the categories right inside this one, or the top ones. Those without an ID number go last.
     *
     * @param  'name'|'idnumber'  $by
     */
    public static function sort(?int $parentId, string $by, bool $descending): void
    {
        DB::transaction(function () use ($parentId, $by, $descending) {
            [$filled, $empty] = Category::where('parent_id', $parentId)->orderBy('position')->orderBy('id')->get()
                ->partition(fn (Category $category) => filled($category->{$by}));

            self::number($filled->sortBy($by, SORT_NATURAL | SORT_FLAG_CASE, $descending)->concat($empty)->values()->all());
        });
    }

    /**
     * Hides or shows a category. What sits inside a hidden one is hidden with it but keeps its own setting, so a
     * subcategory hidden on purpose stays hidden when the one around it is shown.
     */
    public static function setVisible(Category $category, bool $visible): void
    {
        DB::transaction(function () use ($category, $visible) {
            if ($visible && self::hidden($category->parent_id)) {
                throw ValidationException::withMessages(['category' => __('Show the category around :name first.', ['name' => $category->name])]);
            }

            $category->update(['visible' => $visible]);
            self::updateCourses($category);
            Audit::log($visible ? 'category.shown' : 'category.hidden', $category, data: ['name' => $category->name]);
        });
    }

    /** Keeps a course in a hidden category a draft, however it got there. Returns whether the course changed. */
    public static function followHidden(Course $course): bool
    {
        // The usual save changes nothing and needs no query.
        if (! $course->is_published && ! $course->hidden_by_category) {
            return false;
        }

        $hidden = self::hidden($course->category_id);

        if ($hidden && $course->is_published) {
            $course->forceFill(['is_published' => false, 'hidden_by_category' => true]);
        } elseif (! $hidden && $course->hidden_by_category) {
            $course->forceFill(['is_published' => true, 'hidden_by_category' => false]);
        } else {
            return false;
        }

        return true;
    }

    /** Whatever is inside moves to $into first. Without it the category has to be empty; deleted courses count too. */
    public static function delete(Category $category, ?Category $into = null): void
    {
        DB::transaction(function () use ($category, $into) {
            $courses = Course::withTrashed()->where('category_id', $category->id);
            $children = Category::where('parent_id', $category->id);

            if (! $into && ($children->exists() || $courses->exists())) {
                throw ValidationException::withMessages([
                    'category' => __(':name still holds courses or other categories. Move them first. Deleted courses count too.', ['name' => $category->name]),
                ]);
            }

            if ($into && in_array($into->id, self::within($category->id), true)) {
                throw ValidationException::withMessages(['category' => __('Choose a category outside the one you delete.')]);
            }

            if ($into) {
                $courses->eachById(fn (Course $course) => $course->update(['category_id' => $into->id]));
                $children->get()->each(fn (Category $child) => self::save($child, ['parent_id' => $into->id] + $child->only('name', 'idnumber', 'description')));
            }

            $category->delete();
            Audit::log('category.deleted', $category, data: ['name' => $category->name, 'moved_to' => $into?->name]);
        });
    }

    /** Whether this category, or one around it, is hidden. */
    private static function hidden(?int $id): bool
    {
        $all = $id === null ? collect() : Category::get(['id', 'parent_id', 'visible'])->keyBy('id');

        for ($category = $all->get($id ?? 0); $category; $category = $all->get($category->parent_id ?? 0)) {
            if (! $category->visible) {
                return true;
            }
        }

        return false;
    }

    /** After a category was hidden, shown or moved: its courses turn into drafts, or the ones that were published come back. */
    private static function updateCourses(Category $category): void
    {
        Course::whereIn('category_id', self::within($category->id))
            ->where(fn ($query) => $query->where('is_published', true)->orWhere('hidden_by_category', true))
            ->eachById(function (Course $course): void {
                if (self::followHidden($course)) {
                    $course->save();

                    if ($course->is_published) {
                        Enrolments::tellWaitingStudents($course);
                    }
                }
            });
    }

    /** @return array<int, string> */
    private static function paths(?int $under, bool $hiddenToo): array
    {
        /** @var Collection<int|string, Collection<int, Category>> $children */
        $children = Category::orderBy('position')->orderBy('name')
            ->when(! $hiddenToo, fn ($query) => $query->where('visible', true))
            ->get()->groupBy('parent_id');

        $walk = function (?int $parent, string $path) use (&$walk, $children): array {
            $options = [];

            foreach ($children->get((string) $parent, []) as $category) {
                $name = $path.$category->name;
                $options += [$category->id => $name] + $walk($category->id, $name.' / ');
            }

            return $options;
        };

        return $walk($under, '');
    }

    /** @param  array<int, Category>  $order */
    private static function number(array $order): void
    {
        foreach ($order as $position => $category) {
            $category->forceFill(['position' => $position])->save();
        }
    }
}
