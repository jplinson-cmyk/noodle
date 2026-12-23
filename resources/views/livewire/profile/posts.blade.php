<div>
    <x-page-header
        :title="$title"
        :breadcrumbs="[['label' => $person->name, 'url' => route('user.show', array_filter(['user' => $person->id, 'course' => $course?->id]))], ['label' => $title, 'url' => null]]"
    />

    @if ($posts->isEmpty())
        <x-empty-state icon="chat-bubble-left-right" :title="__('Nothing here that you can read')" />
    @else
        <ul class="space-y-4">
            @foreach ($posts as $post)
                <li wire:key="post-{{ $post->id }}" class="rounded-md border border-line bg-surface p-4">
                    <h2 class="font-bold wrap-anywhere"><a href="{{ route('forums.discussion', ['discussion' => $post->discussion, 'post' => $post->id]) }}#post-{{ $post->id }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $post->heading() }}</a></h2>
                    <p class="text-sm wrap-anywhere text-muted">{{ $post->discussion->activity->course->title }} / {{ $post->discussion->activity->title }}, <x-datetime :value="$post->created_at" /></p>
                    <x-markdown :text="$post->body" class="mt-2" />
                </li>
            @endforeach
        </ul>
        <div class="mt-4">{{ $posts->links() }}</div>
    @endif
</div>
