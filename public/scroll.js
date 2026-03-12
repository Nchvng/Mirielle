//SCROLL BUTTONS
const scrollLeftButton = document.querySelectorAll('.scroll-left');
const scrollRightButton = document.querySelectorAll('.scroll-right');
const gridContainer = document.querySelectorAll('.grid');
//Event Listeners 
scrollLeftButton.forEach((button, index) => {
    button.addEventListener('click', () => {
        gridContainer[index].scrollLeft -=300;
    }); 
});

scrollRightButton.forEach((button, index) => {
    button.addEventListener('click', () => {
        gridContainer[index].scrollLeft +=300;
    });
});