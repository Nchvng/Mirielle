function toggleNavDrawer() {
    const drawer = document.getElementById('navDrawer');
    const overlay = document.getElementById('drawerOverlay');
    const hamburger = document.getElementById('hamburger-menu');
    const body = document.body;

    // Toggle the classes
    drawer.classList.toggle('open');
    overlay.classList.toggle('active');
    
    // If the hamburger exists, toggle its animation
    if(hamburger) hamburger.classList.toggle('active');

    // LOCK/UNLOCK SCROLL:
    // If the drawer is open, add 'no-scroll', otherwise remove it
    if (drawer.classList.contains('open')) {
        body.classList.add('no-scroll');
    } else {
        body.classList.remove('no-scroll');
    }
}
// Ensure that if the user clicks a link, the scroll lock is removed
document.querySelectorAll('.mobile-nav-list a').forEach(link => {
    link.addEventListener('click', () => {
      document.body.classList.remove('no-scroll');
    });
}); 




//ONSCROLL LOGIC
window.onscroll = function() {
      const nav = document.getElementById("navbar");
      if (window.pageYOffset > 50) {
        nav.style.boxShadow = "0 4px 20px rgba(0,0,0,0.1)";
      } else {
        nav.style.boxShadow = "none";
      }
    };
    
    function toggleMenu() {
      const navLinks = document.getElementById("nav-links");
      navLinks.classList.toggle("show");
    }