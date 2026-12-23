<?php

use App\Feedback\ExportResponses;
use App\Glossary\PrintGlossary;
use App\Glossary\Spreadsheet;
use App\Livewire\Feedback;
use App\Livewire\Glossary;
use App\Livewire\Lesson;
use App\Livewire\Lti;
use App\Lti\Authorize;
use App\Lti\GradeService;
use App\Lti\Keys;
use App\Lti\LaunchTool;
use App\Lti\Outcomes;
use Illuminate\Support\Facades\Route;

Route::livewire('/activities/{activity}/feedback/answer', Feedback\AnswerFeedback::class)->name('feedback.answer');
Route::livewire('/activities/{activity}/feedback/questions', Feedback\EditQuestions::class)->name('feedback.questions');
Route::livewire('/activities/{activity}/feedback/templates', Feedback\Templates::class)->name('feedback.templates');
Route::livewire('/activities/{activity}/feedback/analysis', Feedback\AnalysisPage::class)->name('feedback.analysis');
Route::livewire('/activities/{activity}/feedback/responses', Feedback\ResponseList::class)->name('feedback.responses');
Route::livewire('/activities/{activity}/feedback/responses/{response}', Feedback\ShowResponse::class)->where('response', '[0-9]{1,9}')->name('feedback.response');
Route::get('/activities/{activity}/feedback/export', ExportResponses::class)->name('feedback.export');

Route::livewire('/activities/{activity}/glossary/entries/create', Glossary\EntryForm::class)->name('glossary.create');
Route::livewire('/activities/{activity}/glossary/entries/{entry}', Glossary\ShowEntry::class)->whereNumber('entry')->name('glossary.entry');
Route::livewire('/activities/{activity}/glossary/entries/{entry}/edit', Glossary\EntryForm::class)->whereNumber('entry')->name('glossary.edit');
Route::livewire('/activities/{activity}/glossary/categories', Glossary\ManageCategories::class)->name('glossary.categories');
Route::livewire('/activities/{activity}/glossary/import', Glossary\ImportEntries::class)->name('glossary.import');
Route::get('/activities/{activity}/glossary/export', Spreadsheet::class)->name('glossary.export');
Route::get('/activities/{activity}/glossary/print', PrintGlossary::class)->name('glossary.print');

Route::livewire('/activities/{activity}/lesson/play', Lesson\PlayLesson::class)->name('lesson.play');
Route::livewire('/activities/{activity}/lesson/pages', Lesson\EditPages::class)->name('lesson.pages');
Route::livewire('/activities/{activity}/lesson/pages/create', Lesson\PageForm::class)->name('lesson.pages.create');
Route::livewire('/activities/{activity}/lesson/pages/{page}/edit', Lesson\PageForm::class)->whereNumber('page')->name('lesson.pages.edit');
Route::livewire('/activities/{activity}/lesson/reports', Lesson\Reports::class)->name('lesson.reports');
Route::livewire('/activities/{activity}/lesson/attempts/{attempt}', Lesson\ShowAttempt::class)->name('lesson.attempt');
Route::livewire('/activities/{activity}/lesson/essays', Lesson\MarkEssays::class)->name('lesson.essays');

Route::livewire('/admin/lti-tools', Lti\ManageTools::class)->name('admin.lti-tools');
Route::livewire('/courses/{course}/lti-tools', Lti\ManageTools::class)->name('courses.lti-tools');
Route::get('/activities/{activity}/launch', LaunchTool::class)->name('lti.launch');

// Called by tools, or by a browser inside a tool's frame, so without a session. Each checks its own proof.
Route::withoutMiddleware(['web', 'auth', 'verified', 'active'])->middleware('throttle:300,1')->group(function () {
    Route::match(['get', 'post'], '/lti/auth', Authorize::class)->name('lti.auth');
    Route::get('/lti/keys', fn () => response()->json(Keys::published()))->name('lti.keys');
    Route::post('/lti/outcomes', Outcomes::class)->name('lti.outcomes');
    Route::post('/lti/token', [GradeService::class, 'token'])->name('lti.token');
    Route::get('/lti/grades/{activity}', [GradeService::class, 'lineItem'])->whereNumber('activity')->name('lti.lineitem');
    Route::post('/lti/grades/{activity}/scores', [GradeService::class, 'score'])->whereNumber('activity');
});
