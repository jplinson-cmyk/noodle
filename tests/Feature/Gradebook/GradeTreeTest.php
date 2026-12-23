<?php

namespace Tests\Feature\Gradebook;

use App\Grades\GradeBook;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** The sums. Expected numbers are worked out by hand in the comments. */
class GradeTreeTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
    }

    #[DataProvider('methods')]
    public function test_each_way_of_adding_up(string $method, float $percent): void
    {
        // 80% of 100, 50% of 20, 50% of 80. The first weighs 2, the others 1.
        $this->set(['aggregation' => $method]);
        $grades = $this->marks([[100, 80, 2], [20, 10, 1], [80, 40, 1]]);

        $this->assertEqualsWithDelta($percent, $this->totals($grades)['percent'], 0.001);
    }

    public static function methods(): array
    {
        return [
            ['weighted_mean', 65],     // (2 × 80 + 50 + 50) / 4
            ['simple_weighted', 65],   // (100 × 80 + 20 × 50 + 80 × 50) / 200
            ['mean', 60],
            ['median', 50],
            ['lowest', 50],
            ['highest', 80],
            ['mode', 50],
        ];
    }

    public function test_natural_shares_what_typed_weights_leave_by_maximum(): void
    {
        // Without weights: 130 of 200 points.
        $grades = $this->marks([[100, 80], [20, 10], [80, 40]]);
        $this->assertEqualsWithDelta(65, $this->totals($grades)['percent'], 0.001);

        // 60% typed. The other 40% is shared 20 : 80, so 8% and 32%. 0.6 × 80 + 0.4 × 50 = 68.
        GradeBook::updateItem(GradeItem::firstWhere('max_points', 100), ['weight' => 60]);
        $this->assertEqualsWithDelta(68, $this->totals($grades)['percent'], 0.001);
        $this->assertEqualsWithDelta(8, GradeBook::tree($this->course->fresh())->weights()['item-'.GradeItem::firstWhere('max_points', 20)->id], 0.001);
    }

    public function test_empty_grades_are_left_out_or_count_as_zero(): void
    {
        $grades = $this->marks([[100, 80], [100, null]]);

        $this->assertEqualsWithDelta(80, $this->totals($grades)['percent'], 0.001);
        $this->assertEqualsWithDelta(50, $this->totals($grades)['marked_share'], 0.001);

        $this->set(['exclude_empty' => false]);
        $this->assertEqualsWithDelta(40, $this->totals($grades)['percent'], 0.001);
    }

    public function test_drop_the_lowest_and_keep_the_highest_always_leave_one_grade(): void
    {
        $this->set(['aggregation' => 'mean', 'drop_lowest' => 1]);
        $grades = $this->marks([[10, 2], [10, 6], [10, 8]]);
        $this->assertEqualsWithDelta(70, $this->totals($grades)['percent'], 0.001);

        $this->set(['drop_lowest' => 9]);
        $this->assertEqualsWithDelta(80, $this->totals($grades)['percent'], 0.001);

        $this->set(['drop_lowest' => 0, 'keep_highest' => 2]);
        $this->assertEqualsWithDelta(70, $this->totals($grades)['percent'], 0.001);
    }

    public function test_extra_credit_adds_on_top_but_never_past_the_maximum(): void
    {
        $grades = $this->marks([[100, 80], [10, 5]]);
        GradeBook::updateItem(GradeItem::firstWhere('max_points', 10), ['extra_credit' => true]);
        $this->assertEqualsWithDelta(85, $this->totals($grades)['percent'], 0.001);

        $grades->each(fn (Grade $grade) => $grade->points = $grade->gradeItem->max_points);
        $this->assertEqualsWithDelta(100, $this->totals($grades)['percent'], 0.001);
    }

    public function test_excluded_and_text_items_do_not_count(): void
    {
        $grades = $this->marks([[100, 80], [100, 20]]);
        GradeItem::factory()->for($this->course)->create(['type' => 'text']);
        $this->assertEqualsWithDelta(50, $this->totals($grades)['percent'], 0.001);

        $grades->last()->excluded = true;
        $this->assertEqualsWithDelta(80, $this->totals($grades)['percent'], 0.001);
    }

    public function test_categories_have_their_own_total_and_the_shares_add_up(): void
    {
        // Homework: the mean of 50% and 100% = 75%. Course: 0.4 × 75 + 0.6 × 90 = 84.
        $homework = GradeBook::saveCategory($this->course, ['name' => 'Homework', 'aggregation' => 'mean', 'weight' => 40]);
        $grades = $this->marks([[10, 5], [20, 20], [100, 90, 60]]);
        GradeItem::whereIn('max_points', [10, 20])->each(fn (GradeItem $item) => GradeBook::move($item, $homework->id));

        $totals = $this->totals($grades);
        $this->assertEqualsWithDelta(84, $totals['percent'], 0.001);
        $this->assertEqualsWithDelta(75, $totals['categories'][$homework->id]['percent'], 0.001);
        $this->assertEqualsWithDelta(100, array_sum($totals['shares']), 0.001);
        $this->assertEqualsWithDelta(20, $totals['shares'][GradeItem::firstWhere('max_points', 10)->id], 0.001);
    }

    public function test_a_minimum_shifts_the_range_of_a_mark_and_of_a_total(): void
    {
        $student = User::factory()->enrolledIn($course = Course::factory()->create())->create();
        $teacher = User::factory()->create();
        $behaviour = GradeItem::factory()->for($course)->create(['min_points' => -10, 'max_points' => 10]);
        $exam = GradeItem::factory()->for($course)->create(['max_points' => 80]);
        GradeBook::record($behaviour, $student, -5, null, $teacher);
        GradeBook::record($exam, $student, 60, null, $teacher);
        $this->assertThrows(fn () => GradeBook::record($behaviour, $student, -10.5, null, $teacher), ValidationException::class);
        $this->assertThrows(fn () => GradeBook::updateItem($behaviour, ['min_points' => 0]), ValidationException::class);

        // Natural still adds up the points: 5 of the 20 steps, and 60 of 80, is 65 of 100.
        $total = fn () => GradeBook::tree($course)->totals(Grade::all()->keyBy('grade_item_id'))['categories'][0];
        $this->assertEqualsWithDelta(['percent' => 65, 'points' => 55, 'min' => -10, 'max' => 90], $total(), 0.001);

        GradeBook::saveCategory($course, ['aggregation' => 'mean', 'min_points' => 1, 'max_points' => 6], GradeBook::tree($course)->root);
        $this->assertEqualsWithDelta(['percent' => 50, 'points' => 3.5, 'min' => 1, 'max' => 6], $total(), 0.001);
    }

    public function test_a_course_without_any_mark_has_no_total(): void
    {
        $this->assertNull($this->totals(collect())['percent']);
        $this->assertNull($this->totals($this->marks([[100, null]]))['percent']);
    }

    /** Settings of the course total. */
    private function set(array $data): void
    {
        GradeBook::saveCategory($this->course, $data, new GradeCategory);
    }

    /**
     * One student's marks, by item id.
     *
     * @param  list<array{0: float, 1: ?float, 2?: float}>  $rows  maximum, mark, weight
     */
    private function marks(array $rows): Collection
    {
        return collect($rows)->mapWithKeys(function (array $row) {
            $item = GradeItem::factory()->for($this->course)->create(['max_points' => $row[0], 'weight' => $row[2] ?? null]);

            return [$item->id => (new Grade(['points' => $row[1]]))->setRelation('gradeItem', $item)];
        });
    }

    private function totals(Collection $grades): array
    {
        return GradeBook::tree($this->course->fresh())->totals($grades);
    }
}
