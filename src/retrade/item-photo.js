// Local Studio artwork is never persisted as a photo.
(function(){
  // Only catalogue IDs resolve to assets. The small parcel is the 64px
  // version of other.webp, available offline and in Data Saver lists.
  const artBase=new URL('../../assets/items/studio/',document.currentScript.src);
  const parcel='data:image/webp;base64,UklGRkwCAABXRUJQVlA4WAoAAAAQAAAAPwAAPwAAQUxQSLsAAAARV6CobSM2Vg69vV4XEQG7Dp23IpzYtrUs3/8j2buTHapNwK25ZYfMFHwCnwzT39eQEtF/RW4bKckemOER6BMx3lhG4ATincOTsgs0iBwmeQmDlsNzNJ49gOUwgxvXlANw5MgxkQO0ItFkcN8ZwZjZhKgt7OLawvz/AKrWBG62oCyx+BcG0t80odDYKukgySsstk45SDGGgTGdLQqJGdwaYkVjTAxlqAExS3Q1gE6pUgPuVYrZGOOxT0QEAFZQOCBqAQAAUAoAnQEqQABAAD6JLpNIJSIhoTf+qgCgEQljAM0D0QcgjDx+3Z54ACksRt1jaVMQJpcx4+iHsSvPbrh+rCVtIBouqZIw88Mq0RgbVjYzz06el7FHEx5roo4OAAD+/P98xewZRv22qRRvKrZ8riFLmFhi1J/gW0Quqd23rK+xEyqwkM2bPVayJbSt9Gh//6fRDC9aJ9SwkmyWdnVPtsf1mcZo7iYem62KSd5U02POpjQaf8qdiTq1lGoI7M+ysc2aTSe27VPlIfTZdcEh14Zaf+3C3/GSpvepUOQePt0ljQDru7i1XfT1+DwTeG0WXFwQTZdk6cVyG7TboQ9fZ1WimnPpVBmLwBN8yRRn0kl3wXBZHOEp6gXQazyxQgi3SMX/RzUzjLlsZO5mi/TrnQiojOICIArOODxKm0tTqHPrG9rdo5DuF1/E3+oX2BDhBpZRGYILmVTUCuIR3ef15DYqnfnlhKBX3kWAAAA=';

  function artwork(item,onFallback){
    const image=new Image();
    image.className='rd-product';
    image.alt='';
    image.width=image.height=224;
    image.loading=onFallback?'eager':'lazy';
    image.decoding='async';
    image.fetchPriority='low';
    onFallback?.('an example image');
    if(!onFallback&&navigator.connection?.saveData){
      image.src=parcel;
      return image;
    }
    const title=item.item||item.title||item.name||'';
    const {id}=window.RETRADEMatch.match(title,item.category);
    image.onerror=()=>{
      image.onerror=null;
      image.src=parcel;
    };
    image.src=new URL(id+'.webp',artBase).href;
    return image;
  }

  function visual(item,onFallback){
    if(!item.photo)return artwork(item,onFallback);
    const image=new Image();
    image.className='ip-photo-img';
    image.decoding='async';
    image.loading=onFallback?'eager':'lazy';
    image.alt='';
    image.onerror=()=>{
      if(image.parentNode)image.replaceWith(artwork(item,onFallback));
    };
    image.src=item.photo;
    return image;
  }

  window.itemPhoto={visual};
})();
