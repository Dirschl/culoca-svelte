<script lang="ts">
  import type { PhotoLink } from './photos';
  import { getSeoSimilarEmbedImageUrl } from '$lib/utils/seoImageUrl';
  import { rememberLocalRouteForItem } from '$lib/returnTo';

  export let photos: PhotoLink[];
  export let heading: string;
  export let origin: string;
  export let showPlace = false;
</script>

{#if photos?.length}
  <section class="photo-links" aria-label={heading} data-nosnippet>
    <h2>{heading}</h2>
    <div class="photo-grid">
      {#each photos as photo (photo.href)}
        <a href={photo.href} on:click={() => rememberLocalRouteForItem(origin)}>
          <img src={getSeoSimilarEmbedImageUrl(photo.slug, photo.thumbnail)} loading="lazy"
            width="240" height="160" alt="" />
          <span>{photo.title}</span>
          {#if showPlace && photo.place}<small>{photo.place}</small>{/if}
        </a>
      {/each}
    </div>
  </section>
{/if}

<style>
  .photo-links { margin: 1.5rem 0 2rem; min-width: 0; width: 100%; }
  h2 { font-size: 1.2rem; margin: 0 0 .85rem; }
  .photo-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 1rem; }
  a { color: inherit; text-decoration: none; overflow-wrap: anywhere; }
  img { display: block; width: 100%; height: auto; aspect-ratio: 3/2; object-fit: cover; border-radius: .65rem; background: var(--bg-tertiary); }
  span { display: block; margin-top: .5rem; font-size: .94rem; font-weight: 600; line-height: 1.35; }
  small { display: block; margin-top: .2rem; color: var(--text-secondary); }
  a:hover span, a:focus-visible span { text-decoration: underline; text-underline-offset: .2em; }
  @media (max-width: 1050px) { .photo-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (max-width: 540px) { .photo-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; } }
</style>
